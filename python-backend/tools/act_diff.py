"""Построчная разница сгенерированных актов с эталоном генерации.

Для разбора есть tests/golden/diff_golden.py, для актов такого не было: эталон
генерации приходилось обновлять, не видя, какие абзацы изменились.

Запуск: venv/Scripts/python.exe tools/act_diff.py [подстрока имени документа]
"""
from __future__ import annotations

import difflib
import json
import logging
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
_BACKEND = os.path.abspath(os.path.join(_THIS, ".."))
for path in (os.path.join(_BACKEND, "app"), os.path.join(_BACKEND, "tests", "golden"),
             os.path.join(_BACKEND, "tests", "golden_gen")):
    sys.path.insert(0, path)

GEN_GOLDEN = os.path.join(_BACKEND, "tests", "golden_gen", "gen_golden_master.json")


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    logging.disable(logging.CRITICAL)
    import _gen_snapshot as snapshot
    from document_analyzer import DocumentAnalyzer
    from document_generator import DocumentGenerator

    only = sys.argv[1] if len(sys.argv) > 1 else None
    golden = json.load(open(GEN_GOLDEN, encoding="utf-8"))
    analyzer, generator = DocumentAnalyzer(), DocumentGenerator()
    changed = 0
    for rel in golden:
        if only and only not in rel:
            continue
        fresh = snapshot.snapshot_one(analyzer, generator, rel)
        if fresh == golden[rel]:
            continue
        changed += 1
        print("#####", os.path.basename(rel))
        old_acts = golden[rel].get("documents") or {}
        new_acts = fresh.get("documents") or {}
        if set(old_acts) != set(new_acts):
            print("   состав актов:", sorted(old_acts), "->", sorted(new_acts))
        for act in sorted(set(old_acts) & set(new_acts)):
            before = old_acts[act]["text"].split("\n")
            after = new_acts[act]["text"].split("\n")
            for line in difflib.unified_diff(before, after, lineterm="", n=0):
                if line.startswith(("---", "+++", "@@")):
                    continue
                print(f"   [{act}] {line[:400]}")
    print("изменилось документов:", changed)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
