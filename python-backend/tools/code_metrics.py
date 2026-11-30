"""Замер размеров и сложности бэкенда: базовая линия для рефакторинга.

Запуск: venv/Scripts/python.exe tools/code_metrics.py [--json отчёт.json]
Сложность считается по AST, без сторонних пакетов: цифра должна быть
воспроизводимой на машине без радона и прочего.
"""
from __future__ import annotations

import argparse
import ast
import io
import json
import os
import subprocess
import sys
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

_THIS = os.path.dirname(os.path.abspath(__file__))
BACK = os.path.abspath(os.path.join(_THIS, os.pardir))
APP_DIR = os.path.join(BACK, "app")
RUFF = os.path.join(BACK, "venv", "Scripts", "ruff.exe")

SKIP_DIRS = {"venv", "__pycache__", ".git", "node_modules"}

# Функция длиннее этого — кандидат на разбор: цифра согласована как граница
# базовой линии, а не как стилевое требование.
LONG_FUNCTION = 150

# Доля строк внутри литералов, после которой модуль считается справочником.
DATA_SHARE = 0.5

TOP_N = 15


def python_files(root: str) -> List[str]:
    """Относительные пути всех .py под каталогом, без venv и кэшей."""
    out: List[str] = []
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            if name.endswith(".py"):
                full = os.path.join(dirpath, name)
                out.append(os.path.relpath(full, root).replace("\\", "/"))
    return sorted(out)


def read_text(path: str) -> str:
    with io.open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


# --- Справочники-данные в коде -----------------------------------------------


def literal_lines(tree: ast.AST) -> set:
    """Номера строк, занятых элементами литералов-контейнеров верхнего уровня."""
    lines: set = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Dict, ast.List, ast.Set, ast.Tuple)):
            continue
        if node.lineno is None or node.end_lineno is None:
            continue
        # Одна строка — это обычный кортеж в коде, а не таблица данных.
        if node.end_lineno <= node.lineno:
            continue
        lines.update(range(node.lineno, node.end_lineno + 1))
    return lines


def data_share(source: str) -> float:
    """Доля строк файла, приходящихся на литералы данных, от 0 до 1."""
    code_lines = [ln for ln in source.splitlines() if ln.strip()]
    if not code_lines:
        return 0.0
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return 0.0
    return len(literal_lines(tree)) / len(code_lines)


# --- Сложность и длина функций -----------------------------------------------


_BRANCH_NODES = (ast.If, ast.For, ast.AsyncFor, ast.While, ast.ExceptHandler,
                 ast.IfExp, ast.Assert, ast.match_case)
_FUNC_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)


def _own_body(func: ast.AST):
    """Узлы функции без тел вложенных функций: у них своя цифра сложности."""
    for child in ast.iter_child_nodes(func):
        if isinstance(child, (*_FUNC_NODES, ast.ClassDef)):
            continue
        yield child
        for sub in ast.walk(child):
            if sub is child:
                continue
            if isinstance(sub, (*_FUNC_NODES, ast.ClassDef)):
                continue
            yield sub


def complexity(func: ast.AST) -> int:
    """Цикломатическая сложность функции: единица плюс каждое ветвление."""
    score = 1
    for node in _own_body(func):
        if isinstance(node, _BRANCH_NODES):
            score += 1
        elif isinstance(node, ast.BoolOp):
            score += len(node.values) - 1
        elif isinstance(node, ast.comprehension):
            score += 1 + len(node.ifs)
    return score


def function_length(func: ast.AST) -> int:
    """Длина функции в строках по номерам строк тела, включая сигнатуру."""
    return (func.end_lineno or func.lineno) - func.lineno + 1


def functions(tree: ast.AST) -> List[Tuple[str, ast.AST]]:
    """Все функции модуля с квалифицированным именем (класс.метод)."""
    out: List[Tuple[str, ast.AST]] = []

    def walk(node: ast.AST, prefix: str) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.ClassDef):
                walk(child, prefix + child.name + ".")
            elif isinstance(child, _FUNC_NODES):
                out.append((prefix + child.name, child))
                walk(child, prefix + child.name + ".")
            else:
                walk(child, prefix)

    walk(tree, "")
    return out


def except_exception_count(tree: ast.AST) -> int:
    """Сколько раз перехватывается голое Exception."""
    found = 0
    for node in ast.walk(tree):
        if not isinstance(node, ast.ExceptHandler) or node.type is None:
            continue
        targets = node.type.elts if isinstance(node.type, ast.Tuple) else [node.type]
        if any(isinstance(t, ast.Name) and t.id == "Exception" for t in targets):
            found += 1
    return found


# --- Импорты ------------------------------------------------------------------


def imported_modules(tree: ast.AST) -> List[str]:
    """Имена модулей, которые импортирует файл (верхний уровень имени)."""
    names: List[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.extend(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.append(node.module.split(".")[0])
    return names


# --- Сбор ---------------------------------------------------------------------


def collect(root: str) -> Dict[str, Any]:
    """Метрики по каталогу. Чистая функция от содержимого файлов."""
    rels = python_files(root)
    own_modules = {os.path.splitext(os.path.basename(r))[0] for r in rels}

    files: List[Dict[str, Any]] = []
    long_funcs: List[Dict[str, Any]] = []
    complex_funcs: List[Dict[str, Any]] = []
    imported_by: Counter = Counter()
    broken: List[str] = []
    total_lines = 0
    data_lines = 0
    except_total = 0

    for rel in rels:
        source = read_text(os.path.join(root, rel))
        lines = len(source.splitlines())
        total_lines += lines
        try:
            tree = ast.parse(source)
        except SyntaxError as exc:
            broken.append(f"{rel}: {exc}")
            files.append({"file": rel, "lines": lines, "imports": 0, "dataShare": 0.0})
            continue

        share = data_share(source)
        if share >= DATA_SHARE:
            data_lines += lines
        imports = imported_modules(tree)
        for name in set(imports):
            if name in own_modules:
                imported_by[name] += 1
        except_total += except_exception_count(tree)

        for name, func in functions(tree):
            length = function_length(func)
            score = complexity(func)
            if length > LONG_FUNCTION:
                long_funcs.append({"name": name, "file": rel, "lines": length})
            complex_funcs.append({"name": name, "file": rel, "complexity": score, "lines": length})

        files.append({
            "file": rel,
            "lines": lines,
            "imports": len(imports),
            "dataShare": round(share, 3),
            "isData": share >= DATA_SHARE,
        })

    return {
        "root": root,
        "filesCount": len(rels),
        "totalLines": total_lines,
        "dataLines": data_lines,
        "exceptException": except_total,
        "files": files,
        "longFunctions": sorted(long_funcs, key=lambda x: -x["lines"]),
        "complexFunctions": sorted(complex_funcs, key=lambda x: -x["complexity"]),
        "importedBy": dict(imported_by),
        "syntaxErrors": broken,
    }


def ruff_summary(target: str) -> Dict[str, Any]:
    """Сводка ruff по кодам правил либо причина, по которой её нет."""
    if not os.path.isfile(RUFF):
        return {"available": False, "reason": f"ruff не найден: {RUFF}"}
    cmd = [RUFF, "check", target, "--output-format", "json"]
    try:
        proc = subprocess.run(cmd, cwd=BACK, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=300)
    except (OSError, subprocess.SubprocessError) as exc:
        return {"available": False, "reason": f"ruff не запустился: {type(exc).__name__}: {exc}"}
    try:
        items = json.loads(proc.stdout or "[]")
    except ValueError:
        return {"available": False, "reason": "ruff вернул не JSON: " + (proc.stderr or "")[:200]}
    by_code = Counter(item.get("code") or "?" for item in items)
    return {"available": True, "total": len(items), "byCode": dict(by_code.most_common())}


# --- Вывод --------------------------------------------------------------------


def render(m: Dict[str, Any], ruff: Dict[str, Any], out) -> None:
    w = lambda line="": print(line, file=out)  # noqa: E731

    w("РАЗМЕРЫ И СЛОЖНОСТЬ БЭКЕНДА")
    w("=" * 72)
    w(f"каталог: {m['root']}")
    w(f"файлов: {m['filesCount']}   строк всего: {m['totalLines']}")
    data_files = [f for f in m["files"] if f.get("isData")]
    share = (m["dataLines"] / m["totalLines"] * 100) if m["totalLines"] else 0
    w(f"из них справочники-данные: {m['dataLines']} строк ({share:.1f}%) в {len(data_files)} файлах")
    for f in sorted(data_files, key=lambda x: -x["lines"]):
        w(f"   {f['file']:45s} {f['lines']:6d}  литералы {f['dataShare'] * 100:.0f}%")
    if m["syntaxErrors"]:
        w()
        w("НЕ РАЗОБРАЛИСЬ:")
        for line in m["syntaxErrors"]:
            w(f"   {line}")

    w()
    w("=" * 72)
    w(f"КРУПНЕЙШИЕ ФАЙЛЫ — топ {TOP_N} по строкам")
    for f in sorted(m["files"], key=lambda x: -x["lines"])[:TOP_N]:
        w(f"   {f['file']:45s} {f['lines']:6d}")

    w()
    w("=" * 72)
    w("ИМПОРТЫ")
    w(f"   импортируют больше всех — топ {TOP_N}:")
    for f in sorted(m["files"], key=lambda x: -x["imports"])[:TOP_N]:
        w(f"      {f['file']:45s} {f['imports']:4d}")
    w(f"   импортируются чаще всех — топ {TOP_N}:")
    for name, cnt in sorted(m["importedBy"].items(), key=lambda x: (-x[1], x[0]))[:TOP_N]:
        w(f"      {name:45s} {cnt:4d}")

    w()
    w("=" * 72)
    w(f"ФУНКЦИИ ДЛИННЕЕ {LONG_FUNCTION} СТРОК — {len(m['longFunctions'])}")
    for f in m["longFunctions"][:TOP_N * 2]:
        w(f"   {f['lines']:5d}  {f['name'][:45]:45s} {f['file']}")
    if len(m["longFunctions"]) > TOP_N * 2:
        w(f"   …и ещё {len(m['longFunctions']) - TOP_N * 2}")

    w()
    w("=" * 72)
    w(f"ЦИКЛОМАТИЧЕСКАЯ СЛОЖНОСТЬ — топ {TOP_N * 2}")
    w("   считается по AST: if/for/while/except/and/or/тернарник/условие comprehension")
    for f in m["complexFunctions"][:TOP_N * 2]:
        w(f"   {f['complexity']:5d}  {f['name'][:45]:45s} {f['file']} ({f['lines']} строк)")
    scores = [f["complexity"] for f in m["complexFunctions"]]
    if scores:
        over = len([s for s in scores if s > 20])
        w(f"   функций всего: {len(scores)}, со сложностью выше 20: {over}")

    w()
    w("=" * 72)
    w(f"except Exception по каталогу: {m['exceptException']}")

    w()
    w("=" * 72)
    w("СВОДКА RUFF")
    if not ruff.get("available"):
        w(f"   сводка ruff не получена: {ruff.get('reason')}")
    else:
        w(f"   замечаний всего: {ruff['total']}")
        for code, cnt in ruff["byCode"].items():
            w(f"      {code:10s} {cnt:4d}")


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Замер размеров и сложности бэкенда")
    ap.add_argument("--root", default=APP_DIR, help="каталог для замера (по умолчанию app/)")
    ap.add_argument("--json", dest="json_path", help="файл с метриками в JSON для сравнения заходов")
    ap.add_argument("--no-ruff", action="store_true", help="не запускать ruff")
    args = ap.parse_args(argv)

    sys.stdout.reconfigure(encoding="utf-8")
    if not os.path.isdir(args.root):
        print(f"каталог недоступен: {args.root}", file=sys.stderr)
        return 2

    metrics = collect(args.root)
    ruff = {"available": False, "reason": "запуск отключён ключом --no-ruff"} if args.no_ruff \
        else ruff_summary(os.path.relpath(args.root, BACK).replace("\\", "/"))
    render(metrics, ruff, sys.stdout)

    if args.json_path:
        with io.open(args.json_path, "w", encoding="utf-8") as f:
            json.dump({"metrics": metrics, "ruff": ruff}, f, ensure_ascii=False,
                      indent=2, sort_keys=True)
        print(f"\nJSON записан: {args.json_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
