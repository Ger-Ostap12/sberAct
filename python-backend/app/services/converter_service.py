"""Конвертер-сайдкар: запуск, остановка, здоровье, сторож простоя и проброс.

Владелец процесса — бэкенд: Electron его не поднимает. Фронт ходит только на
наш origin (:8000), порт конвертера наружу не течёт.
"""
import asyncio
import logging
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

import diagnostics
from api import errors
from fastapi import Request
from fastapi.responses import StreamingResponse

logger = logging.getLogger(__name__)

URL = os.environ.get("CONVERTER_URL", "http://127.0.0.1:8008")
API_URL = os.environ.get("CONVERTER_API_URL", f"{URL}/convert")
# Заголовки соединения не пробрасываем: они описывают hop, а не содержимое.
HOP_HEADERS = {"host", "content-length", "connection", "transfer-encoding"}


def _default_dir() -> Path:
    """converter/ в корне проекта (рядом с python-backend)."""
    return Path(__file__).resolve().parents[3] / "converter"


DIR = Path(os.environ.get("CONVERTER_DIR", str(_default_dir())))
PORT = os.environ.get("CONVERTER_PORT", "8008")
START_TIMEOUT_S = 180  # холодный старт с LLM — десятки секунд, с запасом
# 30 минут: подъём конвертера стоит ~15 с, и прежние 5 минут означали, что
# юрист, отвлёкшийся на звонок, платил их заново.
IDLE_TIMEOUT_S = int(os.environ.get("CONVERTER_IDLE_TIMEOUT_S", "1800"))
IDLE_CHECK_S = 30  # как часто сторож смотрит на простой

process: Optional["subprocess.Popen[bytes]"] = None
_start_lock: Optional["asyncio.Lock"] = None
_client: Optional["httpx.AsyncClient"] = None  # noqa: F821
# Момент последнего обращения к конвертеру; None — им ещё не пользовались.
last_used: Optional[float] = None


def client() -> "httpx.AsyncClient":  # noqa: F821
    """Один клиент на приложение: соединения переиспользуются, а не открываются
    заново на каждый тик поллинга. Закрывается в lifespan."""
    global _client
    import httpx

    if _client is None:
        # Upload скана и синхронный analyze могут длиться десятки секунд;
        # connect короткий — «конвертер не запущен» должен падать быстро.
        _client = httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=3.0))
    return _client


async def close_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _lock() -> "asyncio.Lock":
    """Лок создаём лениво: на импорте модуля event loop ещё нет."""
    global _start_lock
    if _start_lock is None:
        _start_lock = asyncio.Lock()
    return _start_lock


def touch() -> None:
    """Отмечает активность. Монотонные часы: перевод системного времени не собьёт."""
    global last_used
    last_used = time.monotonic()


async def proxy(url: str, request: Request):
    """Прозрачный проброс к конвертеру: тело и content-type как есть, ответ стримится.

    URL приходит собранным: у /convert и /llm разные базы, и суффикс /convert
    добавлять второй раз нельзя.
    """
    import httpx

    touch()  # любой проброс = конвертером пользуются, сторож не трогает
    headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP_HEADERS}
    body = await request.body()
    соединение = client()
    try:
        upstream = await соединение.send(
            соединение.build_request(
                request.method, url,
                headers=headers,
                content=body,
                params=request.query_params,
            ),
            stream=True,
        )
    except httpx.ConnectError as exc:
        raise errors.ConverterUnavailableError(
            "Конвертер не запущен. Запустите конвертацию заново или пропустите её."
        ) from exc
    except httpx.TimeoutException as exc:
        raise errors.ConverterTimeoutError("Конвертер не отвечает (таймаут)") from exc
    except httpx.HTTPError as exc:
        # Обрыв протокола и сброс соединения: ответ нужен внятный, а не 500 с
        # трейсбеком. Текст сбоя идёт в журнал, наружу — общий.
        logger.warning("Сбой связи с конвертером: %s", exc)
        raise errors.ConverterUnavailableError("Сбой связи с конвертером.") from exc

    async def _stream_and_close():
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()  # клиент общий — его закрывает lifespan

    passthrough = {
        k: v for k, v in upstream.headers.items()
        if k.lower() in ("content-type", "content-disposition")
    }
    return StreamingResponse(_stream_and_close(), status_code=upstream.status_code,
                             headers=passthrough)


async def idle_watchdog() -> None:
    """Гасит простаивающий конвертер, возвращая ОС его память."""
    while True:
        await asyncio.sleep(IDLE_CHECK_S)
        try:
            if process is None or last_used is None:
                continue  # нашего процесса нет — гасить нечего (внешний не трогаем)
            idle = time.monotonic() - last_used
            if idle >= IDLE_TIMEOUT_S:
                logger.info("Конвертер простаивал %.0f с — останавливаем", idle)
                kill()
        except Exception:  # сторож не имеет права уронить приложение
            logger.exception("Сбой сторожа простоя конвертера")


async def healthy() -> bool:
    import httpx

    try:
        async with httpx.AsyncClient(timeout=2.0) as соединение:
            res = await соединение.get(f"{URL}/health")
            return res.status_code == 200
    except httpx.HTTPError:
        return False


def command() -> Optional[list]:
    """Команда запуска конвертера; None — не установлен.

    Запускаем НЕ его main.py, а наш лаунчер run_converter.py (тем же venv
    конвертера): у upstream порт захардкожен на 8000, лаунчер поднимает то же
    приложение на CONVERTER_PORT без правок кода конвертера.
    """
    is_windows = sys.platform == "win32"
    py_rel = Path("Scripts" if is_windows else "bin") / ("python.exe" if is_windows else "python")
    # Прод: портируемый Python рядом с конвертером (assemble-converter.ps1), зависимости
    # берём из .venv через PYTHONPATH (см. env). .venv сам не самодостаточен.
    runtime_py = DIR / "pyruntime" / ("python.exe" if is_windows else Path("bin") / "python")
    # install_offline.bat конвертера создаёт `.venv`; `venv` — фолбэк на ручную установку
    candidates = [DIR / ".venv" / py_rel, DIR / "venv" / py_rel]
    venv_python = next((p for p in candidates if p.exists()), None)
    entry = DIR / "main.py"
    # Лаунчер: в проде рядом с конвертером (исходников бэкенда нет), в dev — в app/
    launcher = DIR / "run_converter.py"
    if not launcher.exists():
        launcher = Path(__file__).resolve().parents[1] / "run_converter.py"
    if not entry.exists():
        return None
    if runtime_py.exists():
        return [str(runtime_py), str(launcher)]
    if venv_python is not None:
        return [str(venv_python), str(launcher)]
    return None


def env() -> dict:
    """Доп. env для запуска конвертера: в проде — PYTHONPATH на .venv/site-packages."""
    is_windows = sys.platform == "win32"
    runtime_py = DIR / "pyruntime" / ("python.exe" if is_windows else Path("bin") / "python")
    if not runtime_py.exists():
        return {}
    site = DIR / ".venv" / ("Lib/site-packages" if is_windows else "lib/python3.12/site-packages")
    if not site.exists():
        return {}
    # PYTHONNOUSERSITE: у пользователя может стоять свой Python 3.12 с пакетами в
    # %APPDATA%\Python\Python312\site-packages — они попадают в sys.path РАНЬШЕ
    # PYTHONPATH и способны подменить torch/docling чужой версией. Конвертер обязан
    # брать зависимости только из своего .venv.
    return {"PYTHONPATH": str(site), "PYTHONNOUSERSITE": "1"}


async def start():
    """Поднимает сайдкар, если он ещё не отвечает, и ждёт /health.

    Уже работающий (в т.ч. запущенный вручную или Electron'ом) переиспользуется.
    Любой сбой спавна отдаётся как `{ok: false}`, а не 500: иначе фронт покажет
    юристу пугающий экран вместо «идёт запуск».
    """
    global process

    touch()  # отсчёт простоя ведём от старта, а не от первой конвертации
    # Быстрый путь мимо лока: сервис уже отвечает — сериализовать нечего.
    if await healthy():
        return {"ok": True, "external": process is None}

    async with _lock():
        # Повторная проверка ПОД локом обязательна: пока ждали очередь, конкурент
        # мог уже поднять конвертер. Без неё параллельные вызовы плодят Popen'ы,
        # дерущиеся за один порт.
        if await healthy():
            return {"ok": True, "external": process is None}

        команда = command()
        if команда is None:
            return diagnostics.startup_failure(missing=True)

        try:
            logger.info("Запускаем конвертер: %s", " ".join(команда))
            process = subprocess.Popen(
                команда,
                cwd=str(DIR),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                env={
                    **os.environ,
                    "PYTHONIOENCODING": "utf-8",
                    "PYTHONUNBUFFERED": "1",
                    "CONVERTER_PORT": PORT,
                    "CONVERTER_DIR": str(DIR),
                    **env(),
                },
            )

            capture = diagnostics.ProcessOutput(process)
            deadline = asyncio.get_event_loop().time() + START_TIMEOUT_S
            while asyncio.get_event_loop().time() < deadline:
                if process.poll() is not None:
                    code = process.returncode
                    process = None
                    return diagnostics.startup_failure(capture.output(finished=True), exit_code=code)
                if await healthy():
                    return {"ok": True, "external": False}
                await asyncio.sleep(1.0)

            kill()
            return diagnostics.startup_failure(capture.output(finished=True), timeout=True)
        except Exception as e:
            logger.exception("Сбой запуска конвертера")
            kill()
            return diagnostics.startup_failure(f"{type(e).__name__}: {e}")


def kill() -> None:
    """Глушит НАШ процесс (внешний не трогаем — не мы запускали)."""
    global process
    if process is not None and process.poll() is None:
        logger.info("Останавливаем конвертер (pid %s)", process.pid)
        process.kill()
    process = None


async def status() -> dict:
    running = process is not None and process.poll() is None
    return {"running": running, "healthy": await healthy()}
