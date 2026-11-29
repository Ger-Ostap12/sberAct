"""Модель не склоняет, не суммирует и не меняет формат: значение дословно из документа."""
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import value_readers  # noqa: E402
from llm import autofill, cards, checks, verdict  # noqa: E402

ТЕКСТ = ("Задолженность в общем размере 75 445,80 руб., из которых: 49 962,03 руб. – "
         "просроченный основной долг; 22 740,77 руб. – просроченные проценты.")


def отвечать(ответ):
    """Подмена транспорта: модель отвечает ровно этим, что бы ни спросили."""
    return lambda fragment, ask, candidates: ответ


def прогон(monkeypatch, ответ, поле="principalDebt", значение="49 962,03",
           текст=ТЕКСТ, задача=None):
    monkeypatch.setattr(checks.client, "choose", отвечать(ответ))
    task = задача or checks.task_for(cards.CARDS_BY_FIELD[поле], значение, текст)
    assert task is not None
    итог = []
    checks.run_checks([task], итог.append, fields={"totalDebt": "75 445,80"})
    return итог[0]


def test_подтверждение_не_меняет_значение_поля(monkeypatch):
    # Второй кандидат фрагмента и есть основной долг разбора.
    один = прогон(monkeypatch, {"index": 2, "logprob": -0.01})
    assert один["verdict"] == verdict.CONFIRMED
    assert один["parsed"] == "49 962,03"
    # Слой не вписывает и не переписывает: только повышает доверие.
    assert один["fill"] is None and один["issue"] is None
    assert один["quality"]["source"] == "llm-check"


def test_значение_ответа_дословно_из_документа(monkeypatch):
    один = прогон(monkeypatch, {"index": 1, "logprob": -0.01})
    assert один["verdict"] == verdict.DIFFERENT
    # Ни падежа, ни своего формата: ровно запись документа, вместе с «руб.».
    assert один["value"] in ТЕКСТ


def test_расхождение_несёт_оба_значения_без_правки(monkeypatch):
    один = прогон(monkeypatch, {"index": 1, "logprob": -0.01})
    пометка = один["issue"]
    assert пометка["value"] == "49 962,03"
    assert пометка["reason"] == verdict.DIFFERENT_REASON.format(model=один["value"])
    assert пометка["cleared"] is False


def test_недословный_кандидат_молчит(monkeypatch):
    task = checks.task_for(cards.CARDS_BY_FIELD["principalDebt"], "49 962,03", ТЕКСТ)
    task = dict(task, candidates=["99 999,99 руб."])
    один = прогон(monkeypatch, {"index": 1, "logprob": -0.01}, задача=task)
    assert один["verdict"] == verdict.SILENT
    assert один["value"] is None
    assert один["issue"] is None and один["fill"] is None


def test_ответ_не_целым_числом_молчит(monkeypatch):
    for ответ in ({"index": "1"}, {"index": 1.0}, {"index": True}, {"index": "первый"}):
        один = прогон(monkeypatch, dict(ответ, logprob=-0.01))
        assert один["verdict"] == verdict.SILENT, ответ
        assert один["value"] is None


def test_номер_за_пределами_списка_молчит(monkeypatch):
    один = прогон(monkeypatch, {"index": 9, "logprob": -0.01})
    assert один["verdict"] == verdict.SILENT
    assert один["value"] is None


def test_слой_не_складывает_кандидатов(monkeypatch):
    текст = (ТЕКСТ + "\nКроме того, за нарушение сроков начислены пени в сумме "
             "2 743,00 руб. по условиям кредитного договора, заключённого с заёмщиком.")
    task = checks.task_for_empty(cards.CARDS_BY_FIELD["forfeit"], текст)
    поля = {"totalDebt": "75 445,80", "principalDebt": "49 962,03",
            "interest": "22 740,77", "forfeit": ""}
    monkeypatch.setattr(checks.client, "choose", отвечать({"index": 1, "logprob": -0.01}))
    итог = []
    checks.run_checks([task], итог.append, fields=поля)
    один = итог[0]
    # Арифметика только СВЕРЯЕТ: в поле идёт один кандидат, а не сумма слагаемых.
    assert один["fill"]["value"] == "2 743,00"
    assert value_readers.read_money(один["value"]) == value_readers.read_money("2 743,00")


def test_подстановка_меняет_только_запись_числа():
    for запись in ("2 743,00 руб.", "2743.00 руб.", "2 743 руб.", "1 000 000,55 руб."):
        вид = autofill.money_text(запись)
        assert "руб" not in вид
        assert value_readers.read_money(вид) == value_readers.read_money(запись)


def test_причины_пометок_только_из_констант_слоя():
    # Единственное, что приходит из документа, — значение кандидата; больше
    # никакого текста модели в причинах нет.
    assert "{" not in verdict.CONFIRMED_REASON
    assert "{" not in verdict.DOUBTFUL_REASON
    assert "{" not in verdict.FILL_REASON
    assert verdict.DIFFERENT_REASON.count("{") == 1
    ноль = verdict.as_issue("totalDebt", verdict.DOUBTFUL, "1,00", None)
    assert ноль["reason"] == verdict.DOUBTFUL_REASON
