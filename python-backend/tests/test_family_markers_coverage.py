"""Семейные маркеры шаблонов известны приложению, а не только справочнику."""
import pathlib
import re

import pytest
from document_generator import DocumentGenerator
from docx import Document
from family_blocks import FAMILY_CONDITIONS

TEMPLATES = pathlib.Path(__file__).resolve().parents[2] / "Templates" / "Банкротство" / "Инициирование"
SELF_ACTS = [
    r"ФЛ\Самобанкрот\Незалог\Реализация\Реализация полный текст самобанкротство.docx",
    r"ФЛ\Самобанкрот\Незалог\Реструктуризация\Реструктуризация полный текст самобанкротство.docx",
    r"ИП\Самобанкрот\Незалог\Реализация\Реализация полный текст самобанкротство.docx",
    r"ИП\Самобанкрот\Незалог\Реструктуризация\Реструктуризация полный текст самобанкротство.docx",
]
# Маркеры семьи, органа опеки и транспортного средства: диапазон 1500-1530.
FAMILY_MARKER = re.compile(r"\[(15[0-3]\d(?:\.\d)?)\]")
REFERENCE = pathlib.Path(__file__).resolve().parents[2] / "docs" / "маркера.md"


def markers_of(path):
    doc = Document(str(path))
    texts = [p.text for p in doc.paragraphs]
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                texts.extend(p.text for p in cell.paragraphs)
    return set(FAMILY_MARKER.findall(" ".join(texts)))


@pytest.fixture(scope="module")
def known():
    mapping = set(DocumentGenerator()._base_field_mapping().values())
    return mapping | set(FAMILY_CONDITIONS)


@pytest.mark.parametrize("rel", SELF_ACTS)
def test_маркеры_шаблона_известны_генератору(rel, known):
    markers = markers_of(TEMPLATES / rel)
    assert markers, "в шаблоне нет семейных маркеров — разметка потеряна"
    assert markers <= known, f"маркеры без подстановки: {sorted(markers - known)}"


def test_справочник_в_репозитории_описывает_семейные_маркеры():
    text = REFERENCE.read_text(encoding="utf-8")
    for marker in ("[1500]", "[1500.3]", "[1506]", "[1509]", "[1520]", "[1521]", "[1530]"):
        assert marker in text, f"{marker} не описан в docs/маркера.md"
    for prefix in ("[1510.", "[1511.", "[1512.", "[1513."):
        assert prefix in text, f"слоты {prefix}x) не описаны в docs/маркера.md"
