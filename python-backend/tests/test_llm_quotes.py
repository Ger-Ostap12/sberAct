"""Цитаты документа и довод арифметики: чем юрист решает спор двух значений."""
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import cards, checks, quotes, verdict  # noqa: E402

АБЗАЦ = ("Задолженность в общем размере 75 445,80 руб., из которых: 49 962,03 руб. – "
         "просроченный основной долг; 22 740,77 руб. – просроченные проценты.")

# Разбивка полная: 49 962,03 + 22 740,77 + 2 743,00 = 75 445,80. Без полной
# разбивки довода арифметики не существует — итог не сходится ни с чем.
ПОЛЯ = {"totalDebt": "75 445,80", "principalDebt": "49 962,03",
        "interest": "22 740,77", "forfeit": "2 743,00"}


def выбрать(запись):
    def choose(fragment, ask, candidates):
        for i, c in enumerate(candidates, 1):
            if запись in c:
                return {"index": i, "logprob": -0.01}
        return None
    return choose


def прогон(monkeypatch, запись, поле="principalDebt", значение="49 962,03"):
    monkeypatch.setattr(checks.client, "choose", выбрать(запись))
    task = checks.task_for(cards.CARDS_BY_FIELD[поле], значение, АБЗАЦ)
    итог = []
    checks.run_checks([task], итог.append, fields=dict(ПОЛЯ))
    return итог[0]


def test_цитата_берётся_вокруг_значения():
    цитата = quotes.around(АБЗАЦ, "49 962,03")
    assert "49 962,03" in цитата
    assert "основной долг" in цитата
    assert len(цитата) <= 2 * quotes.MARGIN + len("49 962,03") + 2


def test_значения_нет_во_фрагменте_цитаты_нет():
    assert quotes.around(АБЗАЦ, "1 234 567,89") == ""
    assert quotes.around(АБЗАЦ, "") == ""
    assert quotes.around("", "49 962,03") == ""


def test_запись_значения_может_отличаться_пробелами():
    # В поле формы «49 962,03», в документе неразрывный пробел — это одно
    # значение, и цитата обязана найтись.
    текст = АБЗАЦ.replace("49 962,03", "49 962,03")
    assert "962,03" in quotes.around(текст, "49 962,03")


def test_одинаковую_цитату_второй_раз_не_показываем():
    оба = quotes.both(АБЗАЦ, "49 962,03", "49 962,03 руб")
    assert оба["parsed"] and оба["model"] == ""


def test_цитаты_приходят_с_расхождением(monkeypatch):
    один = прогон(monkeypatch, "75 445,80")
    assert один["verdict"] == verdict.DIFFERENT
    assert "49 962,03" in один["quotes"]["parsed"]
    assert "75 445,80" in один["quotes"]["model"]


def test_арифметика_различает_два_значения(monkeypatch):
    один = прогон(monkeypatch, "75 445,80")
    # С разбором разбивка сходится с объявленным итогом, с выбором модели нет.
    assert один["arithmetic"] == {"parsed": True, "model": False}


def test_у_неденежного_поля_довода_арифметики_нет(monkeypatch):
    текст = ("Ответчик:\nИВАНОВ ИВАН ИВАНОВИЧ ИНН: 644986285759, "
             "Дата рождения: 17.07.1996\n"
             "ПЕТРОВА АННА СЕРГЕЕВНА ИНН: 644122681613, Дата рождения: 20.10.1997\n")
    monkeypatch.setattr(checks.client, "choose", выбрать("17.07.1996"))
    карточка = cards.CARDS_BY_ITEM["debtors.birthDate"]
    task = checks.task_for(карточка, "17.07.1996", текст, field="debtors[0].birthDate")
    итог = []
    checks.run_checks([task], итог.append, fields={})
    assert итог[0]["arithmetic"] is None
    assert "17.07.1996" in итог[0]["quotes"]["parsed"]
