"""Автозаполнение пустого поля: все пять условий сразу, иначе поле остаётся пустым."""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import autofill, cards, checks, verdict  # noqa: E402

# Итог 75 445,80 = основной долг 49 962,03 + проценты 22 740,77 + пени 2 743,00.
# Пени в разборе пустые, и документ называет их единственной суммой в своём абзаце.
ТЕКСТ = ("Задолженность в общем размере 75 445,80 руб., из которых: 49 962,03 руб. – "
         "просроченный основной долг; 22 740,77 руб. – просроченные проценты.\n"
         "Кроме того, за нарушение сроков начислены пени в сумме 2 743,00 руб. "
         "по условиям кредитного договора, заключённого с заёмщиком.")
ПОЛЯ = {"totalDebt": "75 445,80", "principalDebt": "49 962,03",
        "interest": "22 740,77", "forfeit": ""}


def выбрать(номер):
    return lambda fragment, ask, candidates: ({"index": номер, "logprob": -0.01}
                                              if номер is not None else None)


def прогон(monkeypatch, номер, поля=None, текст=ТЕКСТ, поле="forfeit"):
    monkeypatch.setattr(checks.client, "choose", выбрать(номер))
    task = checks.task_for_empty(cards.CARDS_BY_FIELD[поле], текст)
    if task is None:
        return None
    итог = []
    checks.run_checks([task], итог.append, fields=dict(поля or ПОЛЯ))
    return итог[0]


def test_все_пять_условий_заполняем(monkeypatch):
    один = прогон(monkeypatch, 1)
    assert один["verdict"] == verdict.FILLED
    # В поле идёт денежный вид, а не запись документа с «руб».
    assert один["fill"] == {"field": "forfeit", "value": "2 743,00",
                            "reason": verdict.FILL_REASON}
    assert один["quality"]["level"] == "high"
    # Пустому полю пометка не нужна: оно и так пустое, юрист это видит.
    assert один["issue"] is None


def test_заполненное_поле_идёт_обычной_проверкой():
    задачи = checks.collect_tasks({"fields": ПОЛЯ, "rawText": ТЕКСТ})
    по_полю = {t["field"]: t for t in задачи}
    assert по_полю["forfeit"]["empty"] is True
    assert "empty" not in по_полю["principalDebt"]
    assert по_полю["principalDebt"]["parsed"] == "49 962,03"


def test_два_кандидата_в_окне_задачи_не_дают():
    текст = ТЕКСТ.replace("пени в сумме 2 743,00 руб.",
                          "пени в сумме 2 743,00 руб. и 1 000,00 руб.")
    assert checks.task_for_empty(cards.CARDS_BY_FIELD["forfeit"], текст) is None


def test_арифметика_не_сошлась_не_заполняем(monkeypatch):
    текст = ТЕКСТ.replace("2 743,00 руб.", "9 999,00 руб.")
    один = прогон(monkeypatch, 1, текст=текст)
    assert один["verdict"] == verdict.SILENT and один["fill"] is None


def test_модель_сказала_ни_один_не_заполняем(monkeypatch):
    один = прогон(monkeypatch, 0)
    assert один["verdict"] == verdict.SILENT and один["fill"] is None


def test_молчание_слоя_не_заполняем(monkeypatch):
    один = прогон(monkeypatch, None)
    assert один["verdict"] == verdict.SILENT and один["fill"] is None


def test_значение_занято_другим_полем_не_заполняем(monkeypatch):
    поля = dict(ПОЛЯ, penalties="2 743,00")
    один = прогон(monkeypatch, 1, поля=поля)
    assert один["verdict"] == verdict.SILENT and один["fill"] is None


@pytest.mark.parametrize("вид", sorted(cards.NEVER_FILLED_KINDS))
def test_фио_адрес_организация_не_заполняются_никогда(вид):
    assert autofill.may_fill(вид, ["одно значение"], 1, True, False) is False


def test_поле_вне_суммы_арифметикой_не_подтверждается():
    """Госпошлина в сумму слагаемых не входит: без этого запрета арифметика
    подтверждала бы любое значение, потому что сумма от него не зависит."""
    поля = {"totalDebt": "53 476,48", "principalDebt": "51 476,48",
            "interest": "0,00", "loanStateDuty17": "2 000,00"}
    assert autofill.arithmetic_confirms(поля, "stateDuty", "2 606,73") is False
    assert "stateDuty" not in autofill.SUMMABLE


def test_если_итог_сходится_и_без_поля_проверка_пустая():
    """Слагаемые уже дают итог: любое значение сюда его только сломает."""
    поля = {"totalDebt": "3,00", "principalDebt": "1,00", "interest": "2,00"}
    assert autofill.arithmetic_confirms(поля, "forfeit", "0,01") is False


def test_арифметика_требует_итог_и_два_слагаемых():
    без_итога = {"principalDebt": "1,00", "interest": "2,00"}
    assert autofill.arithmetic_confirms(без_итога, "forfeit", "3,00") is False
    одно_слагаемое = {"totalDebt": "3,00", "principalDebt": ""}
    assert autofill.arithmetic_confirms(одно_слагаемое, "forfeit", "3,00") is False
    сходится = {"totalDebt": "3,00", "principalDebt": "1,00"}
    assert autofill.arithmetic_confirms(сходится, "forfeit", "2,00") is True


def test_арифметика_отвергает_нуль_и_мусор():
    поля = {"totalDebt": "3,00", "principalDebt": "1,00"}
    assert autofill.arithmetic_confirms(поля, "forfeit", "0,00") is False
    assert autofill.arithmetic_confirms(поля, "forfeit", "не число") is False


def test_занятость_считается_по_числу_а_не_по_записи():
    поля = {"interest": "1 000,00"}
    assert autofill.value_taken(поля, "forfeit", "1000.00") is True
    assert autofill.value_taken(поля, "interest", "1000.00") is False
    assert autofill.value_taken(поля, "forfeit", "2 000,00") is False


def test_пять_условий_перечислены_по_одному():
    """Любое одно снятое условие запрещает подстановку."""
    assert autofill.may_fill("money", ["одно"], 1, True, False) is True
    assert autofill.may_fill("money", ["одно", "два"], 1, True, False) is False
    assert autofill.may_fill("money", ["одно"], 0, True, False) is False
    assert autofill.may_fill("money", ["одно"], 1, False, False) is False
    assert autofill.may_fill("money", ["одно"], 1, True, True) is False
