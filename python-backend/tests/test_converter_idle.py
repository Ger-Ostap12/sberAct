# -*- coding: utf-8 -*-
"""Сторож простоя: конвертер гаснет сам, если им перестали пользоваться.

UI больше не убивает sidecar после каждого файла (иначе КАЖДЫЙ следующий PDF
платил холодным стартом с загрузкой LLM). Память возвращает этот сторож: процесс
держит ~3.5 ГБ, а Python не умеет выгружать torch/LLM из живого процесса —
только kill (docs/converter_integration_plan.md).
"""
import asyncio
import contextlib
import logging
import os
import sys
import time

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from services import converter_service as конвертер  # noqa: E402


@pytest.fixture(autouse=True)
def _reset():
    конвертер.process = None
    конвертер.last_used = None
    yield
    конвертер.process = None
    конвертер.last_used = None


def _run_watchdog_once(monkeypatch, killed, *, idle_for, timeout=300):
    """Один тик сторожа с отметкой активности, сдвинутой в прошлое на idle_for.

    Часы НЕ подменяем: на time.monotonic работает планировщик asyncio, и его
    подмена ломает event loop (первая версия теста именно так и падала).
    """
    monkeypatch.setattr(конвертер, "IDLE_TIMEOUT_S", timeout)
    monkeypatch.setattr(конвертер, "IDLE_CHECK_S", 0)  # без реального ожидания

    def fake_kill():
        # Настоящий kill обнуляет process в сервисе — без
        # этого сторож в тесте убивал бы на КАЖДОЙ итерации, чего в бою не бывает.
        конвертер.process = None
        killed.append(True)

    monkeypatch.setattr(конвертер, "kill", fake_kill)
    конвертер.last_used = time.monotonic() - idle_for

    async def one_tick():
        task = asyncio.create_task(конвертер.idle_watchdog())
        # CONVERTER_IDLE_CHECK_S=0, поэтому сторож доходит до проверки за пару
        # переключений цикла; больше одного тика нам и не нужно.
        for _ in range(4):
            await asyncio.sleep(0)
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    asyncio.run(one_tick())


def test_idle_converter_is_killed(monkeypatch):
    """Простой дольше таймаута — процесс гасится."""
    killed = []
    конвертер.process = object()  # наш процесс жив
    _run_watchdog_once(monkeypatch, killed, idle_for=301, timeout=300)
    assert killed == [True], "простаивающий конвертер обязан быть остановлен"


def test_recently_used_converter_survives(monkeypatch):
    """Пользовались недавно — не трогаем."""
    killed = []
    конвертер.process = object()
    _run_watchdog_once(monkeypatch, killed, idle_for=10, timeout=300)
    assert killed == [], "активный конвертер останавливать нельзя"


def test_external_converter_not_touched(monkeypatch):
    """Внешний конвертер (не наш Popen) не наш — не убиваем."""
    killed = []
    конвертер.process = None  # запущен снаружи
    _run_watchdog_once(monkeypatch, killed, idle_for=9999, timeout=300)
    assert killed == [], "чужой процесс трогать нельзя"


def test_touch_updates_last_used():
    """_converter_touch двигает отметку активности."""
    конвертер.last_used = None
    before = time.monotonic()
    конвертер.touch()
    assert конвертер.last_used is not None
    assert конвертер.last_used >= before
