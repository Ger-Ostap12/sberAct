"""Замер фоновой проверки по полям: сколько подтверждений и сколько НЕВЕРНЫХ.

Запуск: venv/Scripts/python.exe tools/llm_field_measure.py [поле ...]
Поле карточки массива пишется как «debtors.inn». Правда берётся из ожиданий
(tests/expected) — это сверка по тексту документа, а не вывод программы. Поле
включается только с нулём неверных подтверждений.
"""
from __future__ import annotations

import glob
import io
import json
import logging
import os
import sys
import time
from collections import Counter

_THIS = os.path.dirname(os.path.abspath(__file__))
BACK = os.path.abspath(os.path.join(_THIS, os.pardir))
sys.path.insert(0, os.path.join(BACK, "app"))
sys.path.insert(0, os.path.join(BACK, "tests", "golden"))
sys.path.insert(0, os.path.join(BACK, "tests", "expected"))
logging.disable(logging.CRITICAL)

from document_analyzer import DocumentAnalyzer  # noqa: E402
from dump_doc import путь_по_имени  # noqa: E402
from llm import cards, checks, server, verdict  # noqa: E402

EXPECTATIONS = os.path.join(BACK, "tests", "expected", "expectations", "verified")

# Подпись ожидания, за которой стоит поле карточки. Таблица пишется руками:
# подписи журнала сверки и поля формы — разные словари, и угадывание даёт
# молчаливую потерю ожидания, то есть ложное «замер прошёл».
TRUTH_LABELS = {
    "totalDebt": ("Общая сумма долга", "Общая сумма", "Сумма"),
    "principalDebt": ("Осн. долг", "Основной долг", "ОД"),
    "interest": ("Проценты",),
    "forfeit": ("Неустойка",),
    "penalties": ("Штрафные санкции",),
    "stateDuty": ("Банкротная ГП", "Госпошлина"),
    "representativeName": ("Представитель истца",),
    "debtors.inn": ("ИНН должника",),
    "debtors.snils": ("СНИЛС должника",),
    "debtors.birthDate": ("Дата рождения",),
    "debtors.name": ("ФИО должника", "ФИО/наименование должника"),
    "debtors.address": ("Адрес должника",),
    "thirdParties.name": ("Имя третьего лица",),
    "obligations.contractDate": ("Дата договора", "Дата обязательства"),
    "mortgageProperties.address": ("Адрес в залоге",),
    "mortgageProperties.value": ("Рыночная стоимость залога",),
    "mortgageProperties.startingPrice": ("Начальная продажная цена",),
}

def card_key(card) -> str:
    """Имя поля в замере: «debtors.inn» для карточек массива, иначе поле."""
    return ("%s.%s" % (card.array, card.field)) if card.array else card.field


def _documents():
    """Документы ожиданий: ключ, путь, ожидания."""
    for файл in sorted(glob.glob(os.path.join(EXPECTATIONS, "*.json"))):
        d = json.load(io.open(файл, encoding="utf-8"))
        имя = d.get("документ") or ""
        часть = "корпус" if (d.get("ключ") or "").startswith("корпус") else "свежие"
        путь_файла = путь_по_имени(часть, имя)
        if not путь_файла or not os.path.isfile(путь_файла):
            continue
        yield d.get("ключ"), путь_файла, d.get("ожидания") or []


def _truth(ожидания: list) -> dict:
    """Подпись ожидания -> ждём, только по значениям полей."""
    out = {}
    for o in ожидания:
        if o.get("вид") != "значение":
            continue
        подпись = (o.get("подпись") or "").strip()
        if подпись and подпись not in out:
            out[подпись] = o.get("ждём")
    return out


def _truth_for(key: str, правда: dict):
    """Правда для поля карточки или None, если ожидания о нём молчат."""
    for подпись in TRUTH_LABELS.get(key, ()):
        if подпись in правда:
            return правда[подпись]
    return None


def _value_of(card, result: dict, fields: dict):
    """Значение разбора: плоское поле или ПЕРВАЯ карточка массива.

    Ожидания описывают первую карточку — сверять по ней и будем, иначе
    сравнение уедет на чужую запись и даст ложное красное.
    """
    if not card.array:
        return fields.get(card.field)
    items = checks._items(result, fields, card.array)
    return items[0].get(card.field) if items else None


def measure(только_поля=()):
    analyzer = DocumentAnalyzer()
    по_полю = {}
    неверные = []
    ложные = []
    документов = 0
    t0 = time.time()
    for ключ, путь_файла, ожидания in _documents():
        правда = _truth(ожидания)
        if not правда:
            continue
        result = analyzer.analyze(путь_файла)
        fields = result.get("fields") or {}
        text = result.get("rawText") or ""
        документов += 1
        for card in cards.CARDS:
            key = card_key(card)
            if только_поля and key not in только_поля:
                continue
            ждём = _truth_for(key, правда)
            if ждём in (None, ""):
                continue
            значение = _value_of(card, result, fields)
            счёт = по_полю.setdefault(key, Counter())
            task = checks.task_for(card, значение, text, field=key)
            if task is None:
                счёт["задачи нет"] += 1
                continue
            итог = []
            checks.run_checks([task], итог.append, fields=fields)
            один = итог[0]
            разбор_верен = checks.agree(card.kind, значение, ждём)
            исход = один["verdict"]
            счёт[исход] += 1
            if исход == verdict.CONFIRMED and not разбор_верен:
                счёт["НЕВЕРНОЕ подтверждение"] += 1
                неверные.append((ключ, key, значение, ждём))
            elif исход == verdict.DIFFERENT and not разбор_верен:
                счёт["расхождение по делу"] += 1
            elif исход == verdict.DIFFERENT and разбор_верен:
                счёт["ложное расхождение"] += 1
                ложные.append((ключ, key, значение, один["value"],
                               task["candidates"]))
    return по_полю, неверные, ложные, документов, time.time() - t0


def main() -> int:
    только = tuple(a for a in sys.argv[1:] if not a.startswith("-"))
    if not server.healthy():
        info = server.start(wait_seconds=600.0)
        if not info.get("ok"):
            print("сервер не поднялся:", info.get("reason"))
            return 1
    по_полю, неверные, ложные, документов, затрачено = measure(только)
    print("документов с ожиданиями: %d, за %.0f с" % (документов, затрачено))
    print()
    print("%-30s %9s %9s %6s %9s %10s %10s" % (
        "поле", "совпало", "расхожд.", "ноль", "молчание", "задачи нет", "НЕВЕРНЫХ"))
    всего_неверных = 0
    for поле, счёт in по_полю.items():
        всего_неверных += счёт["НЕВЕРНОЕ подтверждение"]
        print("%-30s %9d %9d %6d %9d %10d %10d" % (
            поле, счёт[verdict.CONFIRMED], счёт[verdict.DIFFERENT],
            счёт[verdict.DOUBTFUL], счёт[verdict.SILENT], счёт["задачи нет"],
            счёт["НЕВЕРНОЕ подтверждение"]))
    print()
    for поле, счёт in по_полю.items():
        if счёт["расхождение по делу"] or счёт["ложное расхождение"]:
            print("%s: расхождений по делу %d, ложных %d" % (
                поле, счёт["расхождение по делу"], счёт["ложное расхождение"]))
    if ложные:
        print()
        print("ложные расхождения (разбор был прав, а модель показала на другое):")
        for ключ, поле, разбор, выбор, кандидаты in ложные:
            print("   %-14s %-26s разбор %-24s модель %-24s из %s" % (
                ключ, поле, разбор, выбор, ", ".join(кандидаты)))
    if неверные:
        print()
        print("НЕВЕРНЫЕ подтверждения:")
        for ключ, поле, разбор, ждём in неверные:
            print("   %-14s %-26s разбор %-24s правда %s" % (
                ключ, поле, разбор, ждём))
    print()
    print("неверных подтверждений всего: %d" % всего_неверных)
    return 1 if всего_неверных else 0


if __name__ == "__main__":
    sys.exit(main())
