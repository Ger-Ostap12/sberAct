"""Маркеры шаблонов, разорванные по run'ам там, куда подстановка не дотягивается.

Запуск: venv/Scripts/python.exe tools/template_marker_reach.py [каталог шаблонов]
Подстановка склеивает run'ы только в обычных абзацах и ячейках первого уровня.
Во врезке, вложенной таблице или неосновном колонтитуле разорванный маркер
молча останется в акте.
"""
from __future__ import annotations

import os
import re
import sys
from collections import Counter
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn

_THIS = os.path.dirname(os.path.abspath(__file__))
TEMPLATES = os.path.join(_THIS, "..", "..", "Templates")
MARKER = re.compile(r"\[(?:\d+(?:\.\d+)*|DATE)\]")
W_P, W_T = qn("w:p"), qn("w:t")
OFF_API = {"txbxContent", "sdtContent", "ins", "smartTag", "footnote", "endnote"}


def own_nodes(paragraph) -> list:
    """Текстовые узлы самого абзаца, без вложенных абзацев врезок."""
    nodes = []
    for node in paragraph.iter(W_T):
        parent = node.getparent()
        while parent is not None and parent.tag != W_P:
            parent = parent.getparent()
        if parent is paragraph:
            nodes.append(node)
    return nodes


def blind_spots(paragraph) -> set:
    found = set()
    depth = 0
    parent = paragraph.getparent()
    while parent is not None:
        local = parent.tag.split("}")[-1]
        depth += local == "tbl"
        if local in OFF_API:
            found.add(local)
        parent = parent.getparent()
    if depth >= 2:
        found.add("nested_tbl")
    if next(paragraph.iter(qn("w:pict")), None) is not None \
            or next(paragraph.iter(qn("w:drawing")), None) is not None:
        found.add("has_figure")
    return found


def roots_of(doc) -> list:
    roots = [("document", doc.part.element)]
    primary = set()
    for section in doc.sections:
        primary.add(id(section.header.part))
        primary.add(id(section.footer.part))
    for rel in doc.part.rels.values():
        if rel.is_external:
            continue
        kind = rel.reltype.rsplit("/", 1)[-1]
        if kind not in ("header", "footer", "footnotes", "endnotes"):
            continue
        element = getattr(rel.target_part, "element", None)
        if element is None:
            continue
        roots.append((kind if id(rel.target_part) in primary else kind + "_nonprimary", element))
    return roots


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(sys.argv[1] if len(sys.argv) > 1 else TEMPLATES)
    files = [f for f in sorted(root.rglob("*.docx")) if not f.name.startswith("~$")]
    classes: Counter = Counter()
    rows = []
    for path in files:
        doc = Document(str(path))
        for kind, element in roots_of(doc):
            for paragraph in element.iter(W_P):
                where = blind_spots(paragraph)
                if kind.endswith("_nonprimary") or kind in ("footnotes", "endnotes"):
                    where.add(kind)
                if not where:
                    continue
                nodes = own_nodes(paragraph)
                whole = set()
                for node in nodes:
                    whole.update(MARKER.findall(node.text or ""))
                for m in MARKER.finditer("".join(n.text or "" for n in nodes)):
                    if m.group(0) not in whole:
                        key = "+".join(sorted(where))
                        classes[key] += 1
                        rows.append((m.group(0), key, path.relative_to(root)))
    print(f"шаблонов: {len(files)}, недостижимых разорванных маркеров: {len(rows)}")
    for key, count in classes.most_common():
        print(f"   {count:4d}  {key}")
    for marker, key, path in rows[:30]:
        print(f"   {marker:8s} {key:28s} {path}")
    return 1 if rows else 0


if __name__ == "__main__":
    raise SystemExit(main())
