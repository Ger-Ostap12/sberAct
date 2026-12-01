"""Текстовые аномалии в эталонных актах генерации: дыры, обрубки, заполнители.

Запуск: venv/Scripts/python.exe tools/act_anomalies.py [--only имя_проверки]
Итоговая строка даёт число вхождений и классов для сравнения до и после правки.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import defaultdict

_THIS = os.path.dirname(os.path.abspath(__file__))
GEN_GOLDEN = os.path.join(_THIS, "..", "tests", "golden_gen", "gen_golden_master.json")

CHECKS = {
    "leftover_marker": r"\[(?:\d+(?:\.\d+)*|DATE)\]",
    "dangling_rub": r"(?:размере|сумме|из них:?|в том числе:?|,|;|–|-|и)\s+руб",
    "empty_number_date": r"№\s*(?:от|,|\.|\))|от\s+(?:г\.|года|,|\.|\))|№\s+от",
    "double_queue": r"\((?:перв|втор|треть)\w+ очередь\)\s*\((?:перв|втор|треть)\w+ очередь\)",
    "space_before_punct": r"\S +[,;:](?!\))",
    "double_punct": r",\s*,|\.\s+\.|;\s*;|:\s*[,.;]|,\s*\.(?!\.)",
    "empty_brackets": r"\(\s*\)|«\s*»",
    "python_literal": r"\b(?:None|nan|null|undefined)\b",
    "repeated_word": r"\b([А-Яа-яЁё]{4,})\s+\1\b",
    "placeholder_value": r"Не указан\w*|Договор_\d+",
    "zero_amount": r"\b0,00\s*руб",
    "rub_dup": r"руб\.?\s*руб|рублей\s+руб",
    "word_as_contract_number": r"№\s*[а-яё]{3,}\b",
    "court_case_mismatch": r"[А-ЯЁ][а-яё-]+(?:ого|его)\s+[а-яё]+(?:ой|ий|ый)\s+суда",
    # Сокращения с точкой («ст.ст.», «п.1») законны: слипшимся считаем только
    # знак после цифры и запятую без пробела.
    "glued_punct": r"\d[.,][а-яё]{3,}|[а-яё]{3,},[а-яё]{2,}",
    "date_commas": r"\b\d{2},\d{2},\d{4}\b",
}


def scan(data: dict) -> dict:
    compiled = {name: re.compile(rx) for name, rx in CHECKS.items()}
    hits = defaultdict(list)
    for rel, entry in data.items():
        for act_id, act in (entry.get("documents") or {}).items():
            text = act.get("text") or ""
            for name, rx in compiled.items():
                for m in rx.finditer(text):
                    a, b = max(0, m.start() - 70), min(len(text), m.end() + 70)
                    hits[name].append((rel, act_id, text[a:b].replace("\n", " | ")))
    return hits


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--only", help="показать одну проверку подробно")
    ap.add_argument("--golden", default=GEN_GOLDEN)
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    data = json.load(open(args.golden, encoding="utf-8"))
    hits = scan(data)
    total = 0
    for name in sorted(hits, key=lambda k: -len(hits[k])):
        if args.only and name != args.only:
            continue
        rows = hits[name]
        total += len(rows)
        print(f"\n{name}: {len(rows)} вхождений, {len({r[0] for r in rows})} док.")
        seen = set()
        for rel, act_id, ctx in rows:
            key = ctx[40:110]
            if key in seen:
                continue
            seen.add(key)
            print(f"   [{os.path.basename(rel)[:40]} / {act_id}] …{ctx}…")
            if len(seen) >= (40 if args.only else 4):
                break
    print(f"\nИТОГО вхождений: {total}, классов: {len(hits)}")
    # Ноль аномалий — достигнутое состояние, и его стережёт код возврата:
    # иначе scripts/check.ps1 не заметил бы возврата к старому.
    return 1 if total else 0


if __name__ == "__main__":
    raise SystemExit(main())
