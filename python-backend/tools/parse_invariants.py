"""Внутренние противоречия в эталоне разбора: суммы, списки, даты, мусор в значениях.

Запуск: venv/Scripts/python.exe tools/parse_invariants.py
Зелёный эталон фиксирует поведение, а не правоту; здесь проверяется согласованность полей.
"""
from __future__ import annotations

import json
import os
import re
import sys
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation

_THIS = os.path.dirname(os.path.abspath(__file__))
GOLDEN = os.path.join(_THIS, "..", "tests", "golden", "golden_master.json")

DATE_KEY = re.compile(r"Date", re.IGNORECASE)
NAME_KEY = re.compile(r"Name$")
REQUISITE_WORD = re.compile(
    r"\b(ИНН|ОГРН|КПП|СНИЛС|адрес|паспорт|дата рождения|тел\.|e-?mail)\b", re.IGNORECASE)


def money(value):
    if value in (None, ""):
        return None
    text = str(value).replace("\xa0", "").replace(" ", "").replace(",", ".")
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def parse_date(value: str):
    m = re.fullmatch(r"(\d{2})\.(\d{2})\.(\d{4})", value.strip())
    if not m:
        return None
    try:
        return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return False


def split(value) -> list:
    return [p.strip() for p in str(value or "").split(",") if p.strip()]


def check(rel: str, snap: dict, add) -> None:
    f = snap.get("fields") or {}
    cards = snap.get("obligations") or []

    total = money(f.get("totalDebt"))
    parts = [money(f.get(k)) for k in ("principalDebt", "interest", "forfeit", "penalties")]
    parts = [p for p in parts if p is not None]
    if total is not None and len(parts) >= 2:
        base = sum(parts)
        duty = money(f.get("stateDuty")) or Decimal(0)
        extra = sum(money(f.get(k)) or Decimal(0) for k in ("loanStateDuty17", "penalty0071"))
        if total not in {base, base + duty, base + extra, base + duty + extra}:
            add("итог не равен сумме частей", rel, f"итог {f.get('totalDebt')}, части {base}")
    req = money(f.get("requirementsSum"))
    if total is not None and req is not None and total != req:
        add("сумма требований расходится с итогом", rel, f"{f.get('requirementsSum')} / {f.get('totalDebt')}")
    for key, items in (snap.get("financeBreakdown") or {}).items():
        values = [money(x) for x in items]
        field = money(f.get(key))
        if field is not None and None not in values and sum(values) != field:
            add("разбивка не равна полю", rel, f"{key}: {sum(values)} / {f.get(key)}")

    numbers, dates = split(f.get("contractNumber")), split(f.get("contractDate"))
    if cards and (len(numbers) != len(cards) or len(dates) != len(cards)):
        add("списки договоров не совпадают с карточками", rel,
            f"карточек {len(cards)}, номеров {len(numbers)}, дат {len(dates)}")
    for number in numbers:
        if not re.search(r"\d", number):
            add("слово вместо номера договора", rel, f.get("contractNumber"))
    for card in cards:
        number, when = str(card.get("contractNumber") or ""), str(card.get("contractDate") or "")
        if re.fullmatch(r"Договор_\d+", number) or "указан" in when.lower():
            add("заполнитель в карточке", rel, f"{number} / {when}")
    if len(cards) > 1 and not all(c.get("amount") for c in cards):
        add("нет суммы по каждому договору", rel, f"карточек {len(cards)}")

    for key, value in f.items():
        if not isinstance(value, str) or not value:
            continue
        if DATE_KEY.search(key):
            for part in split(value):
                parsed = parse_date(part)
                if parsed is None:
                    add("дата не в формате ДД.ММ.ГГГГ", rel, f"{key}={part}")
                elif parsed is False:
                    add("несуществующая дата", rel, f"{key}={part}")
        if NAME_KEY.search(key) and REQUISITE_WORD.search(value):
            add("подпись реквизита в имени", rel, f"{key}={value[:90]}")
        if "******" in value or re.search(r"\[\d+(?:\.\d+)*\]", value):
            add("маркер или звёзды в значении", rel, f"{key}={value[:90]}")
        if "\n" in value or value != value.strip():
            add("перенос или пробелы по краям", rel, f"{key}={value[:90]!r}")

    proc, introduced = f.get("procedureType"), f.get("introducedProcedure")
    if proc and introduced and proc != introduced:
        add("процедура расходится с введённой", rel, f"{proc} / {introduced}")


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    docs = json.load(open(GOLDEN, encoding="utf-8"))
    found = defaultdict(list)
    for rel, snap in docs.items():
        check(rel, snap, lambda kind, r, detail: found[kind].append((r, detail)))
    total = 0
    for kind in sorted(found, key=lambda k: -len(found[k])):
        rows = found[kind]
        total += len(rows)
        print(f"\n{kind}: {len(rows)}")
        for rel, detail in rows[:6]:
            print(f"   {os.path.basename(rel)[:55]:55s} | {str(detail)[:150]}")
    print(f"\nИТОГО противоречий: {total}, классов: {len(found)}, документов: {len(docs)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
