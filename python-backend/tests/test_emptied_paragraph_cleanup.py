"""Опустевший при генерации абзац удаляется; пустые строки шаблона остаются.

Формы фраз взяты из реальных шаблонов Банкротства (неустойка по ст. 137,
судебные расходы по госпошлине, перечни долга).
"""
import re

import pytest
from docx import Document
from docx.enum.text import WD_BREAK
from docx.shared import Pt

from document_generator import DocumentGenerator


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


# Самостоятельные абзацы: без суммы предложение уходит целиком и абзац лишний.
PENALTY_CLAUSE = (
    "В соответствии с пунктом 3 статьи 137 Федерального закона от 26 октября 2002 "
    "№127-ФЗ «О несостоятельности (банкротстве)» требование об установлении неустойки "
    "в сумме [15] рублей учесть отдельно в реестре требований кредиторов, как подлежащие "
    "удовлетворению после погашения основной суммы задолженности и причитающихся процентов."
)
DUTY_COSTS_CLAUSE = (
    "Судебные расходы по уплате государственной пошлины в размере [16] руб. подлежат "
    "отнесению на должника и удовлетворению в порядке, предусмотренном пунктом 3 статьи 137 "
    "Федерального закона от 26.10.2002 №127-ФЗ «О несостоятельности (банкротстве)»."
)
DUTY_RECOVERY_CLAUSE = (
    "Взыскать с должника в пользу кредитора [16] руб. судебных расходов кредитора по уплате "
    "государственной пошлины, которые подлежат удовлетворению в порядке пункта 3 статьи 137 "
    "Федерального закона от 26.10.2002 № 127-ФЗ «О несостоятельности (банкротстве)»."
)

BASE_DATA = {"entityType": "individual", "obligations": []}


def render(gen, paragraphs, data):
    """Абзацы текстом в документ -> генерация -> список текстов абзацев."""
    doc = Document()
    for text in paragraphs:
        doc.add_paragraph(text)
    gen.replace_document_data(doc, {**BASE_DATA, **data})
    return [re.sub(r"\s+", " ", p.text).strip() for p in doc.paragraphs]


@pytest.mark.parametrize("clause,field,marker", [
    (PENALTY_CLAUSE, "forfeit15", "[15]"),
    (DUTY_COSTS_CLAUSE, "stateDuty16", "[16]"),
    (DUTY_RECOVERY_CLAUSE, "stateDuty16", "[16]"),
])
def test_standalone_clause_paragraph_is_removed_without_amount(gen, clause, field, marker):
    texts = render(gen, ["Первый абзац.", clause, "Определение может быть обжаловано."],
                   {field: ""})
    assert texts == ["Первый абзац.", "Определение может быть обжаловано."]
    assert marker not in " ".join(texts)


@pytest.mark.parametrize("clause,field", [
    (PENALTY_CLAUSE, "forfeit15"),
    (DUTY_COSTS_CLAUSE, "stateDuty16"),
    (DUTY_RECOVERY_CLAUSE, "stateDuty16"),
])
def test_standalone_clause_survives_with_amount(gen, clause, field):
    texts = render(gen, ["Первый абзац.", clause, "Определение может быть обжаловано."],
                   {field: "1 234,56"})
    assert len(texts) == 3
    assert "1 234,56" in texts[1]


def test_template_blank_paragraphs_are_kept(gen):
    texts = render(gen, ["Первый абзац.", "", PENALTY_CLAUSE, "", "Последний абзац."],
                   {"forfeit15": ""})
    assert texts == ["Первый абзац.", "", "", "Последний абзац."]


def test_last_paragraph_of_table_cell_is_not_removed(gen):
    doc = Document()
    cell = doc.add_table(rows=1, cols=1).cell(0, 0)
    cell.paragraphs[0].text = PENALTY_CLAUSE
    gen.replace_document_data(doc, {**BASE_DATA, "forfeit15": ""})
    # Word считает ячейку без абзаца повреждённой: абзац остаётся, но пустым.
    assert len(cell.paragraphs) == 1
    assert cell.paragraphs[0].text.strip() == ""


def test_paragraph_with_page_break_is_kept(gen):
    doc = Document()
    paragraph = doc.add_paragraph()
    paragraph.add_run().add_break(WD_BREAK.PAGE)
    paragraph.add_run(PENALTY_CLAUSE)
    doc.add_paragraph("Следующая страница.")
    gen.replace_document_data(doc, {**BASE_DATA, "forfeit15": ""})
    assert len(doc.paragraphs) == 2
    assert doc.paragraphs[0].text.strip() == ""


def test_run_formatting_of_neighbours_is_preserved(gen):
    doc = Document()
    doc.add_paragraph("Шапка.")
    doc.add_paragraph(PENALTY_CLAUSE)
    tail = doc.add_paragraph()
    run = tail.add_run("Судья")
    run.bold = True
    run.font.size = Pt(14)
    gen.replace_document_data(doc, {**BASE_DATA, "forfeit15": ""})
    survivor = doc.paragraphs[-1]
    assert survivor.text == "Судья"
    assert survivor.runs[0].bold is True
    assert survivor.runs[0].font.size == Pt(14)


# Перечни долга: статья уходит, абзац остаётся — в нём есть другой текст.
LIST_CLAUSES = [
    ("задолженности в размере [12] руб., из них: [13] руб. – основной долг, "
     "[14] руб. – проценты, [15] руб. – неустойка, [16] руб. – государственная пошлина."),
    ("из них: [13] руб. – основной долг, [14] руб. – проценты, "
     "[15] руб. – пени, штрафы, неустойки, [16] руб. – государственная пошлина."),
    ("задолженность в размере [12] руб., из которых: [13] руб. – просроченный основной долг, "
     "[14] руб. - просроченные проценты, [15] руб. - неустойка."),
    ("- по кредитным договорам составляет [12] рублей, из них: основного долга в размере "
     "[13] руб., просроченных процентов в размере [14] руб., неустойки в размере [15]."),
    ("задолженности в размере [12] руб., из них: [13] руб.– основной долг, "
     "[14] руб. – проценты, [16] руб. - гос. пошлина."),
]
FILLED = {"totalDebt": "300", "principalDebt": "100", "interest14": "200",
          "forfeit15": "50", "stateDuty16": "60"}


@pytest.mark.parametrize("clause", LIST_CLAUSES)
@pytest.mark.parametrize("missing", ["forfeit15", "stateDuty16", None])
def test_debt_list_item_removed_without_blank_paragraph(gen, clause, missing):
    data = dict(FILLED)
    if missing:
        data[missing] = ""
    texts = render(gen, ["Шапка.", clause, "Хвост."], data)
    assert texts == ["Шапка.", texts[1], "Хвост."]
    body = texts[1]
    assert body
    assert not re.search(r"\[1[2-7]\]", body)
    assert ", ," not in body and ";," not in body
    assert not re.search(r"(?:^|[\s,;:])руб\.", body) or "руб." in body
    if missing == "forfeit15":
        assert "неустойк" not in body.lower() and "пени" not in body.lower()
    if missing == "stateDuty16":
        assert "пошлин" not in body.lower()


# Две госпошлины в одной фразе: все четыре сочетания.
COMBINED_DUTY = ("в размере [12] руб., из них: [13] руб. – основной долг, "
                 "[17] – государственная пошлина, о взыскании с должника "
                 "государственной пошлины в размере [16] руб.")


@pytest.mark.parametrize("loan,bankruptcy", [("70", "60"), ("70", ""), ("", "60"), ("", "")])
def test_combined_duty_all_four_combinations(gen, loan, bankruptcy):
    data = {**FILLED, "loanStateDuty17": loan, "stateDuty16": bankruptcy}
    texts = render(gen, ["Шапка.", COMBINED_DUTY, "Хвост."], data)
    assert texts == ["Шапка.", texts[1], "Хвост."]
    body = texts[1]
    assert "[16]" not in body and "[17]" not in body
    assert ", ," not in body
    assert ("70" in body) is bool(loan)
    assert ("60" in body) is bool(bankruptcy)
    if not loan and not bankruptcy:
        assert "пошлин" not in body.lower()


@pytest.mark.parametrize("loan,bankruptcy", [("70", "60"), ("70", ""), ("", "60"), ("", "")])
def test_separate_duty_paragraphs_all_four_combinations(gen, loan, bankruptcy):
    loan_clause = "Взыскать с должника [17] руб. государственной пошлины по основному требованию."
    texts = render(gen, ["Шапка.", DUTY_COSTS_CLAUSE, loan_clause, "Хвост."],
                   {**FILLED, "loanStateDuty17": loan, "stateDuty16": bankruptcy})
    kept = [t for t in texts if t]
    assert kept[0] == "Шапка." and kept[-1] == "Хвост."
    joined = " ".join(kept)
    assert "[16]" not in joined and "[17]" not in joined
    assert len(kept) == 2 + bool(loan) + bool(bankruptcy)
    assert ("60" in joined) is bool(bankruptcy)
    assert ("70" in joined) is bool(loan)


# Самобанкротные акты: своя формулировка требования о неустойке.
SELF_BANKRUPTCY_CLAUSE = (
    "Требование в размере [15] руб. неустойки следует включить в третью очередь реестра "
    "в соответствии с пунктом 3 статьи 213.27 Закона о банкротстве. "
    "В части неустоек требование подлежит учету отдельно согласно пункту 3 статьи 137 "
    "названного Закона."
)


def test_self_bankruptcy_forfeit_sentence_removed_without_amount(gen):
    texts = render(gen, ["Шапка.", SELF_BANKRUPTCY_CLAUSE, "Хвост."], {**FILLED, "forfeit15": ""})
    # Уходит только предложение с суммой; соседнее об отдельном учёте остаётся.
    assert texts == ["Шапка.", "В части неустоек требование подлежит учету отдельно "
                     "согласно пункту 3 статьи 137 названного Закона.", "Хвост."]


def test_self_bankruptcy_forfeit_sentence_survives_with_amount(gen):
    texts = render(gen, ["Шапка.", SELF_BANKRUPTCY_CLAUSE, "Хвост."], {**FILLED, "forfeit15": "50"})
    assert texts[1].startswith("Требование в размере 50 руб. неустойки следует включить")
    assert "В части неустоек" in texts[1]


COLLATERAL_CLAUSE = (
    "Признать требование в размере [12] руб., из них: [13] руб. – основной долг, "
    "[14] руб. – проценты, [15] руб. – неустойка, [17] руб. – государственная пошлина, "
    "из них: [0007] руб. – как обеспеченные залогом имущества должника, "
    "в том числе [0071] руб. – неустойка."
)
COLLATERAL_DATA = {**FILLED, "loanStateDuty17": "70",
                   "ipCollateralClaimAmount": "900", "penalty0071": "40"}


def test_collateral_forfeit_item_removed_without_amount(gen):
    texts = render(gen, ["Шапка.", COLLATERAL_CLAUSE, "Хвост."],
                   {**COLLATERAL_DATA, "penalty0071": ""})
    assert texts[1].endswith("900 руб. – как обеспеченные залогом имущества должника.")
    assert "в том числе" not in texts[1]


def test_collateral_forfeit_item_survives_with_amount(gen):
    texts = render(gen, ["Шапка.", COLLATERAL_CLAUSE, "Хвост."], COLLATERAL_DATA)
    assert texts[1].endswith("в том числе 40 руб. – неустойка.")


def test_self_bankruptcy_amounts_paragraph_removed(gen):
    clause = ("Требование в размере [13] руб. основного долга, [14] руб. процентов, "
              "[15] руб. неустойки следует включить в третью очередь реестра в соответствии "
              "с пунктом 3 статьи 213.27 Закона о банкротстве. В части неустоек требование "
              "подлежит учету отдельно согласно пункту 3 статьи 137 названного Закона.")
    data = {**FILLED, "selectedApplicationKind": "self"}
    assert render(gen, ["Шапка.", clause, "Хвост."], data) == ["Шапка.", "Хвост."]
    # Не самобанкрот: абзац остаётся со своими суммами.
    kept = render(gen, ["Шапка.", clause, "Хвост."], FILLED)
    assert len(kept) == 3 and "следует включить" in kept[1]
