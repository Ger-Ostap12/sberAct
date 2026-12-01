"""Характеристические тесты инфраструктуры: лаунчер конвертера и уборка актов.

Обе части не покрыты ни golden, ни модульными тестами, а блок 6 будет их
двигать: тесты фиксируют нынешнее поведение, чтобы переезд было с чем сверить.
"""
import asyncio
import os
import sys
import types

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

import run_converter  # noqa: E402
from services import document_store  # noqa: E402


@pytest.fixture
def папка_конвертера(tmp_path):
    (tmp_path / "main.py").write_text("app = object()\n", encoding="utf-8")
    return tmp_path


def test_лаунчер_без_переменной_выходит_с_кодом_2(monkeypatch, capsys):
    monkeypatch.delenv("CONVERTER_DIR", raising=False)
    with pytest.raises(SystemExit) as отказ:
        run_converter.main()
    assert отказ.value.code == 2
    assert "CONVERTER_DIR" in capsys.readouterr().err


def test_лаунчер_без_конвертера_выходит_с_кодом_2(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("CONVERTER_DIR", str(tmp_path))
    with pytest.raises(SystemExit) as отказ:
        run_converter.main()
    assert отказ.value.code == 2
    assert "main.py" in capsys.readouterr().err


def test_лаунчер_поднимает_приложение_конвертера_на_своём_порту(
        monkeypatch, папка_конвертера, tmp_path):
    monkeypatch.setenv("CONVERTER_DIR", str(папка_конвертера))
    monkeypatch.setenv("CONVERTER_PORT", "8123")
    monkeypatch.chdir(tmp_path)

    запуски = []
    фальшивый_uvicorn = types.ModuleType("uvicorn")
    фальшивый_uvicorn.run = lambda app, **kwargs: запуски.append(kwargs)
    monkeypatch.setitem(sys.modules, "uvicorn", фальшивый_uvicorn)
    # В тестовом процессе уже есть свой main (бэкенд) — лаунчер обязан взять
    # конвертерский, добавив его папку в начало пути.
    monkeypatch.delitem(sys.modules, "main", raising=False)

    run_converter.main()

    assert запуски == [{"host": "127.0.0.1", "port": 8123, "log_level": "info"}]
    # Конвертер ищет модели и фронт по относительным путям от своей папки.
    assert os.path.realpath(os.getcwd()) == os.path.realpath(str(папка_конвертера))
    sys.modules.pop("main", None)


def test_порт_по_умолчанию_8008(monkeypatch, папка_конвертера, tmp_path):
    monkeypatch.setenv("CONVERTER_DIR", str(папка_конвертера))
    monkeypatch.delenv("CONVERTER_PORT", raising=False)
    monkeypatch.chdir(tmp_path)
    запуски = []
    фальшивый = types.ModuleType("uvicorn")
    фальшивый.run = lambda app, **kwargs: запуски.append(kwargs)
    monkeypatch.setitem(sys.modules, "uvicorn", фальшивый)
    monkeypatch.delitem(sys.modules, "main", raising=False)

    run_converter.main()
    assert запуски[0]["port"] == 8008
    sys.modules.pop("main", None)


class ГенераторСУборкой:
    def __init__(self, падать=False):
        self.вызовы = []
        self.падать = падать

    def cleanup_old_documents(self, часов):
        self.вызовы.append(часов)
        if self.падать:
            raise OSError("диск занят")


async def прогнать(generator, проходов):
    """Крутит уборщика заданное число проходов, подменив ожидание.

    Подменяется ТОЛЬКО `asyncio` внутри модуля уборки: `run_in_threadpool`
    ходит в anyio и со своим ожиданием сбивал бы счёт проходов.
    """
    задержки = []

    async def без_ожидания(seconds):
        задержки.append(seconds)
        if len(задержки) > проходов:
            raise asyncio.CancelledError

    подмена = types.SimpleNamespace(sleep=без_ожидания, CancelledError=asyncio.CancelledError)
    настоящий = document_store.asyncio
    document_store.asyncio = подмена
    try:
        with pytest.raises(asyncio.CancelledError):
            await document_store.cleanup_loop(generator)
    finally:
        document_store.asyncio = настоящий
    return задержки


def test_первый_проход_раньше_часа_остальные_раз_в_час():
    generator = ГенераторСУборкой()
    задержки = asyncio.run(прогнать(generator, 3))
    assert задержки[0] == document_store.CLEANUP_FIRST_S
    assert задержки[1] == document_store.CLEANUP_EVERY_S
    assert generator.вызовы == [document_store.MAX_AGE_H] * 3


def test_сбой_уборки_не_останавливает_цикл(caplog):
    generator = ГенераторСУборкой(падать=True)
    задержки = asyncio.run(прогнать(generator, 2))
    assert len(задержки) == 3  # два прохода и отмена
    assert len(generator.вызовы) == 2
    assert any("уборки" in запись.getMessage() for запись in caplog.records)
