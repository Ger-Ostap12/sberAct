"""Замер времени: старт анализатора, разбор документов корпуса, генерация актов.

Запуск: venv/Scripts/python.exe tools/bench_analyze.py [--limit 10] [--repeat 3]
Генерация идёт тем же путём, что и golden_gen (авто-роутинг без выбора актов),
поэтому её время сравнимо между заходами, а не зависит от решений юриста.
"""
from __future__ import annotations

import argparse
import io
import json
import logging
import os
import sys
import tempfile
import time
from typing import Any, Dict, List, Optional

_THIS = os.path.dirname(os.path.abspath(__file__))
BACK = os.path.abspath(os.path.join(_THIS, os.pardir))
sys.path.insert(0, os.path.join(BACK, "app"))
sys.path.insert(0, os.path.join(BACK, "tests", "golden"))
sys.path.insert(0, os.path.join(BACK, "tests", "golden_gen"))

from _snapshot import CORPUS_DIR, corpus_files  # noqa: E402

SLOWEST_SHOWN = 5


def percentile(values: List[float], q: float) -> float:
    """Перцентиль с линейной интерполяцией; q задаётся долей от 0 до 1."""
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = q * (len(ordered) - 1)
    low = int(pos)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (pos - low)


def median(values: List[float]) -> float:
    return percentile(values, 0.5)


def stats(values: List[float]) -> Dict[str, float]:
    """Сводка по набору замеров в секундах."""
    return {
        "count": len(values),
        "median": median(values),
        "p95": percentile(values, 0.95),
        "max": max(values) if values else 0.0,
        "total": sum(values),
    }


def documents(corpus: str) -> List[str]:
    """Относительные пути документов. Для своего каталога берём всё, что лежит."""
    if os.path.abspath(corpus) == os.path.abspath(CORPUS_DIR):
        return corpus_files()
    import glob

    out = []
    for ext in ("*.docx", "*.pdf"):
        for f in glob.glob(os.path.join(corpus, "**", ext), recursive=True):
            if "~$" not in os.path.basename(f):
                out.append(os.path.relpath(f, corpus).replace("\\", "/"))
    return sorted(set(out))


def measure_startup():
    """Время импорта модулей и создания анализатора с генератором."""
    started = time.perf_counter()
    from document_analyzer import DocumentAnalyzer
    from document_generator import DocumentGenerator
    imported = time.perf_counter()
    analyzer = DocumentAnalyzer()
    built_analyzer = time.perf_counter()
    generator = DocumentGenerator()
    built_generator = time.perf_counter()
    return {
        "import": imported - started,
        "analyzer": built_analyzer - imported,
        "generator": built_generator - built_analyzer,
        "total": built_generator - started,
    }, analyzer, generator


def measure_one(analyzer, generator, abs_path: str) -> Dict[str, Any]:
    """Разбор и генерация по одному документу; ошибка — тоже результат замера."""
    import _gen_snapshot as gen_snapshot

    row: Dict[str, Any] = {"file": os.path.basename(abs_path)}
    started = time.perf_counter()
    try:
        data = analyzer.analyze(abs_path)
    except Exception as exc:
        row["analyzeError"] = f"{type(exc).__name__}: {exc}"
        row["analyze"] = time.perf_counter() - started
        return row
    row["analyze"] = time.perf_counter() - started

    request = gen_snapshot.generation_request(data)
    with tempfile.TemporaryDirectory() as tmp:
        from pathlib import Path

        generator.generated_dir = Path(tmp)
        started = time.perf_counter()
        try:
            with gen_snapshot.freeze_now():
                result = generator.generate("", request)
        except Exception as exc:
            row["generateError"] = f"{type(exc).__name__}: {exc}"
            row["generate"] = time.perf_counter() - started
            return row
        row["generate"] = time.perf_counter() - started
        if not result.get("success"):
            row["generateSkipped"] = result.get("error_code") or result.get("error") or "неуспех"
    return row


def run(corpus: str, limit: Optional[int], repeat: int, progress=None) -> Dict[str, Any]:
    """Прогон корпуса. Возвращает сырые замеры без интерпретации."""
    startup, analyzer, generator = measure_startup()
    files = documents(corpus)
    if limit:
        files = files[:limit]

    rows: List[Dict[str, Any]] = []
    for run_no in range(1, repeat + 1):
        for i, rel in enumerate(files, 1):
            if progress:
                progress(run_no, i, len(files), rel)
            row = measure_one(analyzer, generator, os.path.join(corpus, rel))
            row["run"] = run_no
            row["rel"] = rel
            rows.append(row)
    return {"corpus": corpus, "startup": startup, "repeat": repeat, "rows": rows}


def summarize(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Свод замеров: перцентили разбора и генерации, самые медленные документы."""
    rows = raw["rows"]
    analyze = [r["analyze"] for r in rows if "analyze" in r and "analyzeError" not in r]
    generate = [r["generate"] for r in rows if "generate" in r and "generateError" not in r]
    slowest = sorted((r for r in rows if "analyze" in r), key=lambda r: -r["analyze"])
    return {
        "corpus": raw["corpus"],
        "repeat": raw["repeat"],
        "startup": raw["startup"],
        "docs": len({r["rel"] for r in rows}),
        "analyze": stats(analyze),
        "generate": stats(generate),
        "analyzeErrors": [r for r in rows if "analyzeError" in r],
        "generateErrors": [r for r in rows if "generateError" in r],
        "generateSkipped": [{"file": r["file"], "reason": r["generateSkipped"]}
                            for r in rows if "generateSkipped" in r],
        "slowest": [{"file": r["file"], "analyze": r["analyze"], "generate": r.get("generate")}
                    for r in slowest[:SLOWEST_SHOWN]],
    }


def render(s: Dict[str, Any], out) -> None:
    w = lambda line="": print(line, file=out)  # noqa: E731

    w("ВРЕМЯ РАЗБОРА И ГЕНЕРАЦИИ")
    w("=" * 72)
    w(f"корпус: {s['corpus']}")
    w(f"документов: {s['docs']}   повторов: {s['repeat']}   замеров: {s['analyze']['count']}")
    st = s["startup"]
    w(f"старт: импорт {st['import']:.2f} с, анализатор {st['analyzer']:.2f} с, "
      f"генератор {st['generator']:.2f} с, итого {st['total']:.2f} с")

    w()
    for title, key in (("РАЗБОР", "analyze"), ("ГЕНЕРАЦИЯ", "generate")):
        d = s[key]
        w(f"{title}: замеров {d['count']}, медиана {d['median']:.2f} с, "
          f"p95 {d['p95']:.2f} с, максимум {d['max']:.2f} с, сумма {d['total']:.1f} с")

    if s["generateSkipped"]:
        w()
        w(f"генерация не дошла до файлов в {len(s['generateSkipped'])} замерах "
          "(ветка шаблонов недоступна, время всё равно учтено):")
        for row in s["generateSkipped"][:SLOWEST_SHOWN]:
            w(f"   {row['file'][:55]:55s} {row['reason']}")

    for title, key in (("разбор", "analyzeErrors"), ("генерация", "generateErrors")):
        if s[key]:
            w()
            w(f"ошибки ({title}): {len(s[key])}")
            for row in s[key][:SLOWEST_SHOWN]:
                w(f"   {row['file'][:55]:55s} {row.get('analyzeError') or row.get('generateError')}")

    w()
    w("=" * 72)
    w(f"САМЫЕ МЕДЛЕННЫЕ {SLOWEST_SHOWN} ПО РАЗБОРУ")
    for row in s["slowest"]:
        gen = f"{row['generate']:.2f}" if row["generate"] is not None else "—"
        w(f"   разбор {row['analyze']:6.2f} с  генерация {gen:>6} с  {row['file'][:55]}")


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Замер времени разбора и генерации по корпусу")
    ap.add_argument("--corpus", default=CORPUS_DIR, help="каталог корпуса документов")
    ap.add_argument("--limit", type=int, help="взять только первые N документов")
    ap.add_argument("--repeat", type=int, default=1, help="число повторов прогона")
    ap.add_argument("--json", dest="json_path", help="файл со сводкой в JSON")
    ap.add_argument("--quiet", action="store_true", help="без индикатора прогресса")
    args = ap.parse_args(argv)

    sys.stdout.reconfigure(encoding="utf-8")
    logging.disable(logging.CRITICAL)  # анализатор очень болтлив на INFO

    if not os.path.isdir(args.corpus):
        print(f"корпус недоступен: {args.corpus}", file=sys.stderr)
        return 2

    def progress(run_no, i, n, rel):
        if not args.quiet:
            print(f"[прогон {run_no}] [{i}/{n}] {rel}", file=sys.stderr)

    summary = summarize(run(args.corpus, args.limit, max(1, args.repeat), progress))
    render(summary, sys.stdout)

    if args.json_path:
        with io.open(args.json_path, "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=2, sort_keys=True)
        print(f"\nJSON записан: {args.json_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
