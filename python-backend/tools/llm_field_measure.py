"""Замер фоновой проверки по полям: сколько подтверждений и сколько НЕВЕРНЫХ.

Запуск: venv/Scripts/python.exe tools/llm_field_measure.py [поле ...]
Правда берётся из ожиданий (tests/expected) — это сверка по тексту документа,
а не вывод программы. Поле включается только с нулём неверных подтверждений.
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
from label_map import ИПОТЕКА, ОБЫЧНЫЙ, путь  # noqa: E402
from llm import cards, checks, server, verdict  # noqa: E402
from value_readers import read_money  # noqa: E402

EXPECTATIONS = os.path.join(BACK, "tests", "expected", "expectations", "verified")
# Подписи ожиданий, за которыми стоят поля карточек.
LABELS = ("Общая сумма долга", "Осн. долг", "Проценты", "Неустойка", "Банкротная ГП")


def _field_of(подпись: str, режим: str, fields: dict):
    """Поле схемы за подписью ожидания. «Осн. долг» — первое заполненное."""
    адрес = путь(подпись, режим)
    if not адрес:
        return None
    вид, значение = адрес
    if вид == "field":
        return значение
    if вид == "first":
        return next((f for f in значение if fields.get(f)), значение[0])
    return None


def _documents():
    """Документы ожиданий: ключ, путь, режим."""
    for файл in sorted(glob.glob(os.path.join(EXPECTATIONS, "*.json"))):
        d = json.load(io.open(файл, encoding="utf-8"))
        имя = d.get("документ") or ""
        часть = "корпус" if (d.get("ключ") or "").startswith("корпус") else "свежие"
        путь_файла = путь_по_имени(часть, имя)
        if not путь_файла or not os.path.isfile(путь_файла):
            continue
        режим = ИПОТЕКА if "ипотек" in имя.lower() else ОБЫЧНЫЙ
        yield d.get("ключ"), путь_файла, режим, d.get("ожидания") or []


def measure(только_поля=()):
    analyzer = DocumentAnalyzer()
    по_полю = {}
    неверные = []
    ложные = []
    документов = 0
    t0 = time.time()
    for ключ, путь_файла, режим, ожидания in _documents():
        result = analyzer.analyze(путь_файла)
        fields = result.get("fields") or {}
        правда = {}
        for o in ожидания:
            подпись = o.get("подпись")
            if подпись not in LABELS or o.get("вид") != "значение":
                continue
            поле = _field_of(подпись, режим, fields)
            if поле:
                правда[поле] = o.get("ждём")
        if not правда:
            continue
        документов += 1
        for card in cards.CARDS:
            if только_поля and card.field not in только_поля:
                continue
            if card.field not in правда:
                continue
            task = checks.task_for(card, fields.get(card.field), result.get("rawText") or "")
            счёт = по_полю.setdefault(card.field, Counter())
            if task is None:
                счёт["задачи нет"] += 1
                continue
            итог = []
            checks.run_checks([task], итог.append, fields=fields)
            один = итог[0]
            разбор_верен = read_money(fields.get(card.field)) == read_money(правда[card.field])
            исход = один["verdict"]
            счёт[исход] += 1
            if исход == verdict.CONFIRMED and not разбор_верен:
                счёт["НЕВЕРНОЕ подтверждение"] += 1
                неверные.append((ключ, card.field, fields.get(card.field),
                                 правда[card.field]))
            elif исход == verdict.DIFFERENT and not разбор_верен:
                счёт["расхождение по делу"] += 1
            elif исход == verdict.DIFFERENT and разбор_верен:
                счёт["ложное расхождение"] += 1
                ложные.append((ключ, card.field, fields.get(card.field),
                               один["value"], task["candidates"]))
    return по_полю, неверные, ложные, документов, time.time() - t0


def main() -> int:
    только = tuple(a for a in sys.argv[1:] if not a.startswith("-"))
    if not server.healthy():
        info = server.start(wait_seconds=600.0)
        if not info.get("ok"):
            print("сервер не поднялся:", info.get("reason"))
            return 1
    по_полю, неверные, ложные, документов, затрачено = measure(только)
    print("документов с ожиданиями по суммам: %d, за %.0f с" % (документов, затрачено))
    print()
    print("%-16s %10s %11s %9s %9s %10s %12s" % (
        "поле", "совпало", "расхожд.", "ноль", "молчание", "задачи нет", "НЕВЕРНЫХ"))
    всего_неверных = 0
    for поле, счёт in по_полю.items():
        всего_неверных += счёт["НЕВЕРНОЕ подтверждение"]
        print("%-16s %10d %11d %9d %9d %10d %12d" % (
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
            print("   %-14s %-16s разбор %-18s модель %-18s из %s" % (
                ключ, поле, разбор, выбор, ", ".join(кандидаты)))
    if неверные:
        print()
        print("НЕВЕРНЫЕ подтверждения:")
        for ключ, поле, разбор, ждём in неверные:
            print("   %-14s %-16s разбор %-18s правда %s" % (ключ, поле, разбор, ждём))
    print()
    print("неверных подтверждений всего: %d" % всего_неверных)
    return 1 if всего_неверных else 0


if __name__ == "__main__":
    sys.exit(main())
