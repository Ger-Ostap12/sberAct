"""Восстановление срока: детектор просьбы и абзац в акте."""
import re

import pytest
from docx import Document

from document_analyzer import DocumentAnalyzer
from document_generator import DocumentGenerator

SENTENCE = "Восстановить срок для подачи заявления о включении"
PRAYER = (
    "ПРОШУ:\n"
    "1. Восстановить срок для подачи заявления о включении ООО ПКО \"Голиаф\" "
    "в реестр требований кредиторов Должника.\n"
    "2. Признать обоснованным и включить требование в третью очередь.\n"
)


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


@pytest.mark.parametrize("text, expected", [
    (PRAYER, True),
    ("Восстановить пропущенный процессуальный срок для подачи заявления о включении", True),
    ("Прошу восстановить срок на подачу заявления о включении в реестр", True),
    ("Ходатайствуем о восстановлении пропущенного срока на предъявление требований", True),
    ("Восстановить срок для предъявления требований кредитора", True),
    ("Прошу признать срок непропущенным", True),
    ("Восстановить пропущенный срок включения в реестр требований кредиторов", True),
    # Срок устранения нарушений — не просьба о восстановлении.
    ("Предложить заявителю в срок до 24.06.2026 устранить допущенные нарушения", False),
    ("Установить срок для рассмотрения заявления до 19.05.2026 включительно", False),
    ("Признать обоснованным и включить требование в третью очередь.", False),
    ("", False),
])
def test_detects_request(analyzer, text, expected):
    fields = {}
    analyzer._detect_restore_term_request(fields, text)
    assert fields.get("restoreTermRequest", False) is expected


def act(gen, data, head="О П Р Е Д Е Л И Л:"):
    doc = Document()
    doc.add_paragraph("Мотивировочная часть.")
    doc.add_paragraph(head)
    doc.add_paragraph("Признать обоснованным и включить [989] в третью очередь.")
    gen._insert_restore_term_paragraph(doc, data)
    return [re.sub(r"\s+", " ", p.text).strip() for p in doc.paragraphs]


@pytest.mark.parametrize("doc_type", sorted(DocumentGenerator._RESTORE_TERM_DOC_TYPES))
@pytest.mark.parametrize("head", ["О П Р Е Д Е Л И Л:", "ОПРЕДЕЛИЛ:", "Р Е Ш И Л:"])
def test_paragraph_inserted_after_head(gen, doc_type, head):
    texts = act(gen, {"restoreTermRequest": True, "_current_doc_type": doc_type}, head)
    assert texts[2].startswith(SENTENCE)
    assert "[989]" in texts[2]
    assert texts[3].startswith("Признать обоснованным")


def test_no_request_no_paragraph(gen):
    texts = act(gen, {"_current_doc_type": "short_text"})
    assert not any(SENTENCE in t for t in texts)


@pytest.mark.parametrize("doc_type", ["postponement", "return_general", None])
def test_other_document_types_untouched(gen, doc_type):
    texts = act(gen, {"restoreTermRequest": True, "_current_doc_type": doc_type})
    assert not any(SENTENCE in t for t in texts)


def test_not_duplicated_on_second_call(gen):
    data = {"restoreTermRequest": True, "_current_doc_type": "short_text"}
    doc = Document()
    doc.add_paragraph("О П Р Е Д Е Л И Л:")
    doc.add_paragraph("Признать обоснованным и включить [989] в третью очередь.")
    gen._insert_restore_term_paragraph(doc, data)
    gen._insert_restore_term_paragraph(doc, data)
    assert sum(SENTENCE in p.text for p in doc.paragraphs) == 1


def test_creditor_name_substituted_in_real_template(gen):
    template = (gen._templates_root() / "Банкротство" / "Включение в РТК" / "ФЛ"
                / "Кредиторы" / "Незалог" / "Реализация"
                / "Вкл в РТК реализация резолютивная часть.docx")
    doc = Document(str(template))
    gen.replace_document_data(doc, {
        "restoreTermRequest": True, "_current_doc_type": "short_text",
        "entityType": "individual", "creditorName": "ООО ПКО «Голиаф»",
        "principalDebt13": "3 000", "interest14": "840", "forfeit15": "2 440",
        "debtAmount": "6 280",
    })
    text = "\n".join(gen._paragraph_text(p) for p in gen._iter_all_paragraphs(doc))
    assert SENTENCE in text
    assert "ООО ПКО «Голиаф» в реестр требований кредиторов Должника" in re.sub(r"\s+", " ", text)
    assert "[989]" not in text


NARRATIVE = ("15.05.2026 (согласно штампу канцелярии) [989] обратилось с заявлением "
             "о включении в третью очередь реестра требований кредиторов должника "
             "задолженности по кредитному договору.")


@pytest.mark.parametrize("doc_type", sorted(DocumentGenerator._RESTORE_TERM_DOC_TYPES))
def test_narrative_names_restore_term(gen, doc_type):
    """Описательная часть называет предмет заявления с восстановлением срока."""
    doc = Document()
    doc.add_paragraph(NARRATIVE)
    doc.add_paragraph("Заявление [989] о включении в реестр требований кредиторов "
                      "должника направлено в Арбитражный суд.")
    gen._apply_restore_term_narrative(doc, {"restoreTermRequest": True,
                                            "_current_doc_type": doc_type})
    тексты = [p.text for p in doc.paragraphs]
    assert "с заявлением о восстановлении срока и включении в третью очередь" in тексты[0]
    assert "Заявление [989] о восстановлении срока и включении в реестр" in тексты[1]


def test_narrative_untouched_without_request(gen):
    doc = Document()
    doc.add_paragraph(NARRATIVE)
    gen._apply_restore_term_narrative(doc, {"_current_doc_type": "acceptance"})
    assert doc.paragraphs[0].text == NARRATIVE


def test_narrative_not_doubled(gen):
    doc = Document()
    doc.add_paragraph(NARRATIVE)
    data = {"restoreTermRequest": True, "_current_doc_type": "acceptance"}
    gen._apply_restore_term_narrative(doc, data)
    gen._apply_restore_term_narrative(doc, data)
    assert doc.paragraphs[0].text.count("о восстановлении срока и включении") == 1


def test_act_heading_untouched(gen):
    """Заголовок акта «ОПРЕДЕЛЕНИЕ о включении в реестр» не меняется."""
    doc = Document()
    doc.add_paragraph("ОПРЕДЕЛЕНИЕ")
    doc.add_paragraph("о включении в реестр требований кредиторов")
    gen._apply_restore_term_narrative(doc, {"restoreTermRequest": True,
                                            "_current_doc_type": "acceptance"})
    assert doc.paragraphs[1].text == "о включении в реестр требований кредиторов"
