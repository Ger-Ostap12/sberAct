"""У самобанкрота суммы в акт не попадают, а кредитор в акте только первый."""
import re

import pytest
from document_generator import DocumentGenerator
from docx import Document

AMOUNT_CLAUSE = (
    "Требование в размере [13] руб. основного долга, [14] руб. процентов и [15] руб. "
    "неустойки предъявлено кредитором [989]."
)
DUTY_CLAUSE = "Судебные расходы по уплате государственной пошлины в размере [16] руб. отнести на должника."
CREDITOR_CLAUSE = "Кредитор: [989], адрес: [988], ИНН [991]."

SELF = {"entityType": "individual", "obligations": [], "selectedApplicationKind": "self"}
AMOUNTS = {"principalDebt": "100 000", "interest14": "5 000", "forfeit15": "1 000",
           "stateDuty16": "300", "totalDebt": "106 300"}


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


def render(gen, paragraphs, data):
    doc = Document()
    for text in paragraphs:
        doc.add_paragraph(text)
    gen.replace_document_data(doc, data)
    return [re.sub(r"\s+", " ", p.text).strip() for p in doc.paragraphs if p.text.strip()]


def test_суммы_самобанкрота_не_печатаются(gen):
    texts = render(gen, [AMOUNT_CLAUSE, DUTY_CLAUSE, "Определение может быть обжаловано."],
                   {**SELF, **AMOUNTS})
    together = " ".join(texts)
    for amount in ("100 000", "5 000", "1 000", "300", "106 300"):
        assert amount not in together
    assert "Определение может быть обжаловано." in texts


def test_в_обычном_акте_суммы_остаются(gen):
    texts = render(gen, [DUTY_CLAUSE], {**SELF, **AMOUNTS, "selectedApplicationKind": "other"})
    assert "300" in texts[0]


def test_в_акт_идёт_первый_кредитор(gen):
    data = {**SELF, "creditors": [
        {"name": "ПАО Сбербанк", "address": "г. Москва, ул. Вавилова, 19", "inn": "7707083893"},
        {"name": "АО Тбанк", "address": "г. Москва, 1-й Волоколамский пр-д, 10", "inn": "7710140679"},
    ]}
    texts = render(gen, [CREDITOR_CLAUSE], data)
    assert "ПАО Сбербанк" in texts[0]
    assert "Тбанк" not in texts[0]


def test_свой_кредитор_не_перетирается_списком(gen):
    data = {**SELF, "creditorName": "АО Тбанк",
            "creditors": [{"name": "ПАО Сбербанк", "address": "", "inn": ""}]}
    texts = render(gen, [CREDITOR_CLAUSE], data)
    assert "АО Тбанк" in texts[0]
