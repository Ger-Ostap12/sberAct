"""Бюджет времени и порог отключения: слабая машина не мешает работе."""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import budget, checks  # noqa: E402

ЗАДАЧА = {"field": "principalDebt", "fragment": "Долг 100 руб.", "ask": "Какой долг?",
          "kind": "money", "parsed": "100,00", "candidates": ["100 руб"]}


@pytest.fixture(autouse=True)
def без_отключения():
    budget.reset()
    yield
    budget.reset()


def медленно(секунд):
    """Подмена вызова модели: отвечает верно, но тратит заданное время."""
    часы = {"сейчас": 0.0}

    def choose(fragment, ask, candidates):
        часы["сейчас"] += секунд
        return {"index": 1, "logprob": -0.01}

    return choose, часы


def test_бюджет_не_мешает_обычной_машине(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    итог = []
    причина = checks.run_checks([ЗАДАЧА] * 5, итог.append, fields={})
    assert причина is None and len(итог) == 5


def test_исчерпанный_бюджет_останавливает_прогон(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    часы = {"t": 0.0}
    monkeypatch.setattr(checks.time, "monotonic", lambda: часы.update(t=часы["t"] + 5) or часы["t"])
    итог = []
    причина = checks.run_checks([ЗАДАЧА] * 20, итог.append, fields={},
                                budget=budget.Budget(seconds=12.0))
    assert причина == budget.BUDGET_REASON
    # Три проверки по пять секунд: прогон встал, а не доехал до двадцатой.
    assert len(итог) == 3


def test_две_медленные_подряд_отключают_слой():
    б = budget.Budget()
    б.note(budget.SLOW_CALL_SEC + 1)
    assert budget.disabled() is None
    б.note(budget.SLOW_CALL_SEC + 1)
    assert budget.disabled() and "отключён" in budget.disabled()


def test_одна_медленная_это_случайность():
    """Подкачка весов с диска бывает и на хорошей машине."""
    б = budget.Budget()
    б.note(budget.SLOW_CALL_SEC + 1)
    б.note(0.5)
    б.note(budget.SLOW_CALL_SEC + 1)
    assert budget.disabled() is None


def test_отключение_останавливает_следующий_прогон(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    budget.disable("машина не справляется")
    итог = []
    причина = checks.run_checks([ЗАДАЧА] * 3, итог.append, fields={})
    assert причина == "машина не справляется" and итог == []


def test_отключение_живёт_до_сброса():
    budget.disable("первая причина")
    budget.disable("вторая причина")
    assert budget.disabled() == "первая причина"
    budget.reset()
    assert budget.disabled() is None


def test_бюджет_считает_только_проверки(monkeypatch):
    """Разбор документа в бюджет не входит: бюджет про слой, а не про форму."""
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    б = budget.Budget(seconds=60.0)
    checks.run_checks([ЗАДАЧА] * 2, lambda one: None, fields={}, budget=б)
    assert б.spent < 1.0


def test_порог_взят_из_замера():
    """Числа не из воздуха: 1,98 с медиана и 7,2 с на документ без видеоядра."""
    assert budget.SLOW_CALL_SEC >= 5 * 1.98
    assert budget.DOCUMENT_BUDGET_SEC >= 5 * 7.2


def test_отключение_видно_в_состоянии_прогрева():
    """Иначе юрист до перезапуска бэкенда не узнает, что проверок больше нет."""
    import asyncio

    import llm_api

    assert asyncio.run(llm_api.warmup_status())["checksDisabled"] is None
    budget.disable("машина не справляется")
    assert asyncio.run(llm_api.warmup_status())["checksDisabled"] == "машина не справляется"
