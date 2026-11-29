"""Исход проверки: совпало, другое значение, ноль, молчание."""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import cards, checks, verdict  # noqa: E402

АБЗАЦ = ("Задолженность в общем размере 75 445,80 руб., из которых: 49 962,03 руб. – "
         "просроченный основной долг; 22 740,77 руб. – просроченные проценты.")


def выбрать(запись):
    """Подмена выбора: модель отвечает номером кандидата с этой записью."""
    def choose(fragment, ask, candidates):
        for i, c in enumerate(candidates, 1):
            if запись in c:
                return {"index": i, "logprob": -0.01}
        return None
    return choose


def задача(поле="principalDebt", значение="49 962,03"):
    return checks.task_for(cards.CARDS_BY_FIELD[поле], значение, АБЗАЦ)


def test_исход_по_номеру_ответа():
    assert verdict.decide(None, False) == verdict.SILENT
    assert verdict.decide(0, False) == verdict.DOUBTFUL
    assert verdict.decide(2, True) == verdict.CONFIRMED
    assert verdict.decide(2, False) == verdict.DIFFERENT


def test_пометка_только_у_расхождения_и_нуля():
    assert verdict.as_issue("totalDebt", verdict.CONFIRMED, "1,00", "1,00") is None
    assert verdict.as_issue("totalDebt", verdict.SILENT, "1,00", None) is None
    другое = verdict.as_issue("totalDebt", verdict.DIFFERENT, "1,00", "2,00")
    ноль = verdict.as_issue("totalDebt", verdict.DOUBTFUL, "1,00", None)
    assert "2,00" in другое["reason"] and другое["value"] == "1,00"
    assert другое["cleared"] is False and ноль["cleared"] is False
    assert "не нашла" in ноль["reason"]


def test_доверие_только_у_совпадения():
    assert verdict.as_quality("totalDebt", verdict.DIFFERENT) is None
    assert verdict.as_quality("totalDebt", verdict.DOUBTFUL) is None
    assert verdict.as_quality("totalDebt", verdict.SILENT) is None
    запись = verdict.as_quality("totalDebt", verdict.CONFIRMED)
    assert запись["level"] == "high" and запись["source"] == "llm-check"


def test_совпадение_поднимает_доверие(monkeypatch):
    """Модель назвала то же значение: пометки нет, доверие высокое."""
    monkeypatch.setattr(checks.client, "choose", выбрать("49 962,03"))
    итог = []
    checks.run_checks([задача()], итог.append)
    один = итог[0]
    assert один["verdict"] == verdict.CONFIRMED
    assert один["issue"] is None
    assert один["quality"]["level"] == "high"


def test_другой_кандидат_даёт_пометку_с_двумя_значениями(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    итог = []
    checks.run_checks([задача("principalDebt", "49 962,03")], итог.append)
    один = итог[0]
    assert один["verdict"] == verdict.DIFFERENT
    assert один["quality"] is None
    assert один["parsed"] == "49 962,03"
    assert один["value"] in один["issue"]["reason"]
    assert один["issue"]["value"] == "49 962,03"


def test_ноль_это_сомнительно(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 0, "logprob": -0.4})
    итог = []
    checks.run_checks([задача()], итог.append)
    assert итог[0]["verdict"] == verdict.DOUBTFUL
    assert итог[0]["value"] is None
    assert итог[0]["issue"]["reason"] == verdict.DOUBTFUL_REASON


def test_молчание_не_даёт_ни_пометки_ни_доверия(monkeypatch):
    monkeypatch.setattr(checks.client, "choose", lambda f, a, c: None)
    итог = []
    checks.run_checks([задача()], итог.append)
    один = итог[0]
    assert один["verdict"] == verdict.SILENT
    assert один["issue"] is None and один["quality"] is None


def test_запись_числа_другая_а_значение_то_же(monkeypatch):
    """«49962.03» и «49 962,03» — одно значение, это совпадение, а не расхождение."""
    текст = АБЗАЦ.replace("49 962,03", "49962.03")
    task = checks.task_for(cards.CARDS_BY_FIELD["principalDebt"], "49 962,03", текст)
    monkeypatch.setattr(checks.client, "choose", выбрать("49962.03"))
    итог = []
    checks.run_checks([task], итог.append)
    assert итог[0]["verdict"] == verdict.CONFIRMED


def test_значение_разбора_не_перезаписывается(monkeypatch):
    """Слой отдаёт исход, а не новое значение: поле остаётся как было."""
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    task = задача()
    итог = []
    checks.run_checks([task], итог.append)
    assert task["parsed"] == "49 962,03"
    assert итог[0]["parsed"] == "49 962,03"


@pytest.mark.parametrize("исход", [verdict.CONFIRMED, verdict.DIFFERENT,
                                   verdict.DOUBTFUL, verdict.SILENT])
def test_исход_и_пометка_не_противоречат(исход):
    пометка = verdict.as_issue("totalDebt", исход, "1,00", "2,00")
    доверие = verdict.as_quality("totalDebt", исход)
    assert not (пометка and доверие)
