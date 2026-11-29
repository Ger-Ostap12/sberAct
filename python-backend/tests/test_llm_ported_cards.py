"""Карточки полей, перенесённых со слоя блочных подсказок (пункт 7.11)."""
import dataclasses
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import value_scanners  # noqa: E402
from llm import cards, checks, verdict  # noqa: E402

# Два ответчика в одной записи: у модели появляется настоящий выбор, чей это
# ИНН и чьё имя. ИНН взяты настоящие по контрольной сумме — иначе читатель
# значений их отбросит и кандидатов не будет.
ЗАПИСЬ = (
    "Ответчики:\n"
    "ИВАНОВ ИВАН ИВАНОВИЧ ИНН: 644986285759, Дата рождения: 17.07.1996,\n"
    "Адрес регистрации: 413105, САРАТОВСКАЯ ОБЛАСТЬ, г. ЭНГЕЛЬС, "
    "ул. ОДЕССКАЯ, д. 9, кв. 46\n"
    "ПЕТРОВА АННА СЕРГЕЕВНА ИНН: 644122681613, Дата рождения: 20.10.1997,\n"
    "Адрес регистрации: 410002, САРАТОВСКАЯ ОБЛАСТЬ, г. САРАТОВ, "
    "ул. ЧЕРНЫШЕВСКОГО, д. 4, кв. 12\n")

РЕЗУЛЬТАТ = {
    "rawText": ЗАПИСЬ,
    "fields": {},
    "debtors": [
        {"name": "ИВАНОВ ИВАН ИВАНОВИЧ", "inn": "644986285759",
         "birthDate": "17.07.1996",
         "address": "413105, САРАТОВСКАЯ ОБЛАСТЬ, г. ЭНГЕЛЬС, ул. ОДЕССКАЯ, д. 9, кв. 46"},
        {"name": "ПЕТРОВА АННА СЕРГЕЕВНА", "inn": "644122681613",
         "birthDate": "20.10.1997", "address": ""},
    ],
}


def включить(monkeypatch, *ключи, карточек=1):
    """Включены ровно перечисленные карточки: проверяем одно правило за раз."""
    выбранные = {cards.CARDS_BY_ITEM[k] for k in ключи}
    monkeypatch.setattr(cards, "CARDS", tuple(
        dataclasses.replace(c, enabled=c in выбранные,
                            items=карточек if c in выбранные else c.items)
        for c in cards.CARDS))


def выбрать(запись):
    """Модель отвечает номером кандидата, в котором есть эта запись."""
    def choose(fragment, ask, candidates):
        for i, c in enumerate(candidates, 1):
            if запись in c:
                return {"index": i, "logprob": -0.01}
        return None
    return choose


@pytest.fixture
def инн_включён(monkeypatch):
    включить(monkeypatch, "debtors.inn", карточек=2)


def test_проверяется_только_первая_карточка_массива(monkeypatch):
    """Замер идёт по первой карточке, поэтому дальше первой слой не ходит."""
    включить(monkeypatch, "debtors.inn")
    assert [t["field"] for t in checks.collect_tasks(РЕЗУЛЬТАТ)] == ["debtors[0].inn"]


def test_ключ_поля_массива_с_индексом(инн_включён):
    задачи = checks.collect_tasks(РЕЗУЛЬТАТ)
    assert [t["field"] for t in задачи] == ["debtors[0].inn", "debtors[1].inn"]
    # В окне оба ИНН: вопрос «чей это ИНН» имеет смысл только при выборе.
    assert len(задачи[0]["candidates"]) == 2


def test_пустая_ячейка_массива_не_проверяется(monkeypatch):
    включить(monkeypatch, "debtors.address", карточек=2)
    задачи = checks.collect_tasks(РЕЗУЛЬТАТ)
    assert [t["field"] for t in задачи] == ["debtors[0].address"]


def test_вопрос_без_выбора_не_задаётся(инн_включён):
    один = dict(РЕЗУЛЬТАТ, debtors=[РЕЗУЛЬТАТ["debtors"][0]],
                rawText="Ответчик:\nИВАНОВ ИВАН ИВАНОВИЧ ИНН: 644986285759\n")
    assert checks.collect_tasks(один) == []


def test_массив_не_заполняется_автоматически(monkeypatch):
    включить(monkeypatch, "debtors.inn", "debtors.address", карточек=2)
    пустой = dict(РЕЗУЛЬТАТ, debtors=[{"inn": "", "address": ""}])
    assert checks.collect_tasks(пустой) == []


def test_роль_значения_проверяется_выбором(monkeypatch, инн_включён):
    monkeypatch.setattr(checks.client, "choose", выбрать("644986285759"))
    итог = []
    checks.run_checks(checks.collect_tasks(РЕЗУЛЬТАТ)[:2], итог.append)
    свой, чужой = итог
    assert свой["verdict"] == verdict.CONFIRMED
    # Второму ответчику модель показала ИНН первого — это расхождение по роли.
    assert чужой["verdict"] == verdict.DIFFERENT
    assert чужой["issue"]["field"] == "debtors[1].inn"
    assert чужой["issue"]["cleared"] is False


def test_фрагмент_адреса_не_склеивает_строки():
    """Граница адреса — конец строки, поэтому склейка уводит в адрес чужую запись."""
    найдено = value_scanners.scan_all(ЗАПИСЬ, ("address",))[0]
    фрагмент = cards.fragment_at(ЗАПИСЬ, найдено.start, найдено.end, "address", 2)
    assert "\n" in фрагмент
    кандидаты = [t for t, _ in checks._candidates(фрагмент, "address")]
    assert len(кандидаты) == 2
    assert кандидаты[0].endswith("кв. 46")


def test_адрес_сверяется_с_допуском_на_запись():
    форма = "413105, САРАТОВСКАЯ ОБЛАСТЬ, г. ЭНГЕЛЬС, ул. ОДЕССКАЯ, д. 9, кв. 46"
    assert checks.agree("address", форма, форма.replace("413105, ", ""))
    assert not checks.agree("address", форма, "410002, г. САРАТОВ, ул. ЧЕРНЫШЕВСКОГО, 4")


def test_имя_сверяется_без_оглядки_на_регистр():
    assert checks.agree("fio", "ИВАНОВ ИВАН ИВАНОВИЧ", "Иванов Иван Иванович")
    assert not checks.agree("fio", "ИВАНОВ ИВАН ИВАНОВИЧ", "Петрова Анна Сергеевна")


def test_реквизит_с_битой_контрольной_суммой_не_кандидат(monkeypatch):
    включить(monkeypatch, "debtors.inn", карточек=2)
    текст = ЗАПИСЬ.replace("644122681613", "644122681614")
    один = dict(РЕЗУЛЬТАТ, rawText=текст)
    один["debtors"] = [dict(РЕЗУЛЬТАТ["debtors"][0]),
                       dict(РЕЗУЛЬТАТ["debtors"][1], inn="644122681614")]
    поля = [t["field"] for t in checks.collect_tasks(один)]
    # Значение с битой суммой кандидатом не становится, и второго кандидата
    # у первого ответчика больше нет — вопрос не задаётся вовсе.
    assert поля == []


def test_текстовое_значение_в_пометке_дословно(monkeypatch, инн_включён):
    monkeypatch.setattr(checks.client, "choose", выбрать("644986285759"))
    итог = []
    checks.run_checks(checks.collect_tasks(РЕЗУЛЬТАТ)[1:2], итог.append)
    assert итог[0]["value"] == "644986285759"
    assert итог[0]["value"] in ЗАПИСЬ
