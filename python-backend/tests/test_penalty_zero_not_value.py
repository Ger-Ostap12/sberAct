"""Нулевая неустойка — не значение: штрафы из заявления доезжают до акта."""
import re

import pytest
from docx import Document

from document_generator import DocumentGenerator

BASE = {
    "_current_doc_type": "short_text", "entityType": "individual",
    "creditorName": "АО «ТБанк»", "principalDebt": "34 696,19",
    "principalDebt13": "34 696,19", "interest": "2 599,47",
    "interest14": "2 599,47", "debtAmount": "37 490,52", "totalDebt": "37 490,52",
}


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


def resolution(gen, extra):
    template = (gen._templates_root() / "Банкротство" / "Включение в РТК" / "ФЛ"
                / "Кредиторы" / "Незалог" / "Реализация"
                / "Вкл в РТК реализация резолютивная часть.docx")
    doc = Document(str(template))
    gen.replace_document_data(doc, {**BASE, **extra})
    text = "\n".join(gen._paragraph_text(p) for p in gen._iter_all_paragraphs(doc))
    return re.sub(r"\s+", " ", text)


@pytest.mark.parametrize("zero", ["0,00", "0", "0.00", "", None])
def test_penalties_reach_act_when_forfeit_is_zero(gen, zero):
    """«194,86 руб. – штрафы» входит в общую сумму, значит и в разбивку акта."""
    text = resolution(gen, {"penalties": "194,86", "forfeit": zero, "forfeit15": zero})
    assert "194,86" in text
    assert "пунктом 3 статьи 137" in text


def test_zero_penalty_drops_clause_and_paragraph(gen):
    text = resolution(gen, {"penalties": "0,00", "forfeit": "0,00", "forfeit15": "0,00"})
    assert "неустойк" not in text.lower()
    assert "пунктом 3 статьи 137" not in text


def test_real_forfeit_kept(gen):
    text = resolution(gen, {"forfeit": "2 440", "forfeit15": "2 440"})
    assert "2 440 руб. – неустойка" in text or "2 440 руб. неустойки" in text
    assert "пунктом 3 статьи 137" in text
