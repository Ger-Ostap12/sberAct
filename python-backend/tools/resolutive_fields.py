"""Поля, которые печатаются в резолютивной части актов.

Запуск: venv/Scripts/python.exe tools/resolutive_fields.py [--write]
Собирает маркеры из шаблонов-резолютивок, переводит их в имена полей по карте
document_generator и сверяет с app/llm/resolutive_fields.py. С --write
перезаписывает реестр.
"""
from __future__ import annotations

import ast
import io
import os
import re
import sys

from docx import Document

_THIS = os.path.dirname(os.path.abspath(__file__))
BACK = os.path.abspath(os.path.join(_THIS, os.pardir))
TEMPLATES = os.path.abspath(os.path.join(BACK, os.pardir, "Templates"))
REGISTRY = os.path.join(BACK, "app", "llm", "resolutive_fields.py")
GENERATOR = os.path.join(BACK, "app", "document_generator.py")

MARKER = re.compile(r"\[(\d+(?:\.\d+)*)\]")


def field_mapping() -> dict:
    """Карта «поле -> номер маркера» из литерала document_generator.

    В литерале есть распаковки словарных сборок (дети, созаёмщики): их
    считаем отдельно, литералы берём как есть.
    """
    source = io.open(GENERATOR, encoding="utf-8").read()
    for node in ast.walk(ast.parse(source)):
        if not (isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict)):
            continue
        if not any(getattr(t, "id", None) == "field_mapping" for t in node.targets):
            continue
        mapping = {}
        for key, value in zip(node.value.keys, node.value.values, strict=True):
            if key is None:
                mapping.update(eval(ast.unparse(value), {"range": range}))  # noqa: S307
            else:
                mapping[ast.literal_eval(key)] = ast.literal_eval(value)
        return mapping
    raise RuntimeError("карта field_mapping не найдена в document_generator")


def _markers(path: str) -> set:
    try:
        doc = Document(path)
    except Exception:
        return set()
    pieces = [p.text for p in doc.paragraphs]
    for table in doc.tables:
        for row in table.rows:
            pieces.extend(cell.text for cell in row.cells)
    return set(MARKER.findall("\n".join(pieces)))


def collect() -> tuple:
    """Поля резолютивок и число просмотренных шаблонов."""
    mapping = field_mapping()
    by_marker: dict = {}
    for field, marker in mapping.items():
        by_marker.setdefault(str(marker), []).append(field)

    markers, seen = set(), 0
    for folder, _dirs, files in os.walk(TEMPLATES):
        for name in files:
            if not name.lower().endswith(".docx") or name.startswith("~$"):
                continue
            if "резолютив" not in name.lower():
                continue
            seen += 1
            markers |= _markers(os.path.join(folder, name))
    return sorted({f for m in markers for f in by_marker.get(m, [])}), seen, len(markers)


def _module_text(fields: list) -> str:
    lines = ['"""Поля резолютивной части актов. Собрано tools/resolutive_fields.py."""',
             "", "RESOLUTIVE_FIELDS = frozenset(("]
    lines += ['    "%s",' % f for f in fields]
    lines += ["))", ""]
    return "\n".join(lines)


def main() -> int:
    fields, templates_seen, markers_seen = collect()
    print("шаблонов-резолютивок %d, маркеров в них %d, полей за ними %d"
          % (templates_seen, markers_seen, len(fields)))
    text = _module_text(fields)
    if "--write" in sys.argv:
        io.open(REGISTRY, "w", encoding="utf-8", newline="\n").write(text)
        print("реестр перезаписан:", REGISTRY)
        return 0
    current = io.open(REGISTRY, encoding="utf-8").read() if os.path.isfile(REGISTRY) else ""
    if current.replace("\r\n", "\n") == text:
        print("реестр совпадает с шаблонами")
        return 0
    print("реестр РАСХОДИТСЯ с шаблонами; запусти с --write")
    return 1


if __name__ == "__main__":
    sys.exit(main())
