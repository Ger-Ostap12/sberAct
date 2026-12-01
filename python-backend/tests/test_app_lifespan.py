"""Жизненный цикл приложения: что поднимается на старте и что гасится на выходе.

Осиротевший конвертер или llama-server держат гигабайты и порт, поэтому выход
проверяется отдельно: он обязан отработать даже когда часть шагов падает.
"""
import asyncio
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import app_factory  # noqa: E402
from services import converter_service, document_store  # noqa: E402


@pytest.fixture
def тихий_цикл(monkeypatch):
    """Сторож простоя и уборщик заменены на вечное ожидание без работы."""
    async def ничего():
        await asyncio.Event().wait()

    monkeypatch.setattr(converter_service, "idle_watchdog", ничего)
    monkeypatch.setattr(document_store, "cleanup_loop", lambda generator: ничего())


@pytest.fixture
def следы(monkeypatch):
    # Настоящий shutdown_executor гасит общий пул подсказок НА ВСЮ СЕССИЮ, и
    # соседние тесты LLM потом падают с «cannot schedule new futures».
    import llm_api

    следы = {"kill": 0, "close": 0, "пул": 0}
    monkeypatch.setattr(llm_api, "shutdown_executor",
                        lambda: следы.__setitem__("пул", следы["пул"] + 1))
    monkeypatch.setattr(converter_service, "kill", lambda: следы.__setitem__("kill", следы["kill"] + 1))

    async def закрыть():
        следы["close"] += 1

    monkeypatch.setattr(converter_service, "close_client", закрыть)
    return следы


async def прожить(приложение=None):
    async with app_factory.lifespan(приложение):
        await asyncio.sleep(0)


def test_на_выходе_конвертер_гасится_и_клиент_закрывается(тихий_цикл, следы):
    asyncio.run(прожить())
    assert следы["kill"] == 1
    assert следы["close"] == 1


def test_пул_подсказок_останавливается(тихий_цикл, следы):
    """Незавершённая подсказка держала выход интерпретатора на 3 секунды."""
    asyncio.run(прожить())
    assert следы["пул"] == 1


def test_фоновые_задачи_снимаются(тихий_цикл, следы):
    """Сторож и уборщик — задачи-демоны: после выхода ни одна не остаётся живой."""
    async def сценарий():
        async with app_factory.lifespan(None):
            задачи = [z for z in asyncio.all_tasks() if z is not asyncio.current_task()]
            await asyncio.sleep(0)
        return задачи

    задачи = asyncio.run(сценарий())
    assert len(задачи) == 2, задачи
    assert all(z.done() for z in задачи)


def test_сбой_остановки_llm_не_мешает_выходу(тихий_цикл, следы, monkeypatch, caplog):
    """llama-server может не остановиться — конвертер всё равно обязан умереть."""
    from llm import server as llm_server

    def не_смог():
        raise RuntimeError("процесс не отвечает")

    monkeypatch.setattr(llm_server, "stop", не_смог)
    asyncio.run(прожить())
    assert следы["kill"] == 1
    assert any("llama-server" in запись.getMessage() for запись in caplog.records)


def test_сбой_закрытия_клиента_не_ломает_выход(тихий_цикл, следы, monkeypatch):
    async def отказ():
        raise OSError("сокет уже закрыт")

    monkeypatch.setattr(converter_service, "close_client", отказ)
    asyncio.run(прожить())  # не должно бросить наружу
    assert следы["kill"] == 1
