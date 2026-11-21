"""Подсветка акта и зачистка пустых мест: вставленное зелёным, пустое красным."""

import os
import sys

import pytest
from docx import Document
from docx.oxml.ns import qn

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))

from document_generator import DocumentGenerator  # noqa: E402

ДАННЫЕ = {
    "caseNumber": "А53-1234/2026",
    "judge": "Ерёмин Ф.Ф.",
    "date": "17.07.2026",
    "creditorName": "ООО ПКО «ФИЛБЕРТ»",
    "applicantName": "Сафина Рушания Ильдаровна",
    "applicantNameGenitive": "Сафиной Рушании Ильдаровны",
    "entityType": "individual",
    "obligations": [],
}


@pytest.fixture
def gen():
    return DocumentGenerator()


def акт(gen, абзацы, **поля):
    doc = Document()
    for текст in абзацы:
        doc.add_paragraph(текст)
    данные = dict(ДАННЫЕ)
    данные.update(поля)
    gen.replace_document_data(doc, данные)
    return doc


def текст(doc):
    return "\n".join(p.text for p in doc.paragraphs)


def выделенные(doc, цвет):
    out = []
    for r in doc.element.body.iter(qn("w:r")):
        hl = r.find(qn("w:rPr") + "/" + qn("w:highlight"))
        if hl is not None and hl.get(qn("w:val")) == цвет:
            out.append("".join(t.text for t in r.iter(qn("w:t"))))
    return out


class TestПодсветка:
    def test_вставленное_зелёным_пустое_красным(self, gen):
        doc = акт(gen, ["Дело № [1], кредитор [989], срок до [19]."])
        assert выделенные(doc, "red") == ["******"]
        зелёные = выделенные(doc, "green")
        assert "А53-1234/2026" in зелёные
        assert "ООО ПКО «Филберт»" in зелёные

    def test_текст_шаблона_не_подсвечен(self, gen):
        doc = акт(gen, ["Дело № [1] рассмотрено."])
        assert "рассмотрено" not in " ".join(выделенные(doc, "green"))

    def test_подсветка_не_меняет_текст(self, gen):
        doc = акт(gen, ["Кредитор [989] и должник [2.1] по делу № [1]."])
        assert текст(doc) == ("Кредитор ООО ПКО «Филберт» и должник Сафиной Рушании Ильдаровны "
                              "по делу № А53-1234/2026.")


class TestПустыеМеста:
    def test_пустой_слот_договора_уходит(self, gen):
        doc = акт(gen, ["заключили договор № [110] от [100], № [111] от [101] (далее – Договоры)."],
                  obligations=[{"contractNumber": "1/25", "contractDate": "06.03.2025"}])
        assert "№ 1/25 от 06.03.2025 (далее – Договоры)." in текст(doc)
        assert "№ от" not in текст(doc)

    def test_перечень_договоров_пуст_целиком(self, gen):
        doc = акт(gen, ["Кредитор и должник заключили: [110]."])
        assert "заключили: ******" in текст(doc)

    def test_номер_без_даты_и_дата_без_номера(self, gen):
        doc = акт(gen, ["опубликованы на сайте ЕФРСБ № [9] от [11]."],
                  efirsbPublicationDate="02.12.2025")
        assert "ЕФРСБ № ****** от 02.12.2025." in текст(doc)

    def test_запятая_без_пробела_разделяется(self, gen):
        doc = акт(gen, ["должник [2.1] (ИНН [4],адрес: [6])."], inn="6165231794",
                  applicantAddress="г. Ростов-на-Дону")
        assert "ИНН 6165231794, адрес: г. Ростов-на-Дону" in текст(doc)


class TestФНС:
    def test_недоимка_из_основного_долга_очереди(self, gen):
        doc = акт(gen, ["включить в третью очередь в размере [34.3] руб. – недоимка."],
                  fnsQ3LoanDebt="4 500,08", _fnsCreditor=True)
        assert "в размере 4 500,08 руб. – недоимка." in текст(doc)

    def test_недоимка_из_подытога_без_пеней(self, gen):
        doc = акт(gen, ["включить во вторую очередь в размере [34.2] руб. – недоимка."],
                  fnsQ2Total="104 786,66", _fnsCreditor=True)
        assert "в размере 104 786,66 руб. – недоимка." in текст(doc)

    def test_требование_без_суммы_не_печатается(self, gen):
        doc = акт(gen, ["Начало. Включить в третью очередь в размере [34.3] руб. – недоимка. Конец."],
                  _fnsCreditor=True)
        assert текст(doc).strip() == "Начало. Конец."

    def test_пустой_компонент_первым_в_перечне(self, gen):
        doc = акт(gen, ["в размере [12] руб., из них: [34.2] руб. – недоимка (вторая очередь), "
                        "[34.3] руб. – недоимка (третья очередь)."],
                  totalDebt="855,35", fnsQ3LoanDebt="831,00", _fnsCreditor=True)
        assert "из них: 831 руб. – недоимка (третья очередь)." in текст(doc)


class TestНазваниеИПадежи:
    def test_слово_шаблона_перед_маркером_не_дублируется(self, gen):
        doc = акт(gen, ["Ассоциация «[987]» представила кандидатуру."],
                  sroName="Ассоциация «СРО АУ «Меркурий»")
        assert "Ассоциация Ассоциация" not in текст(doc)
        assert "Ассоциация «СРО АУ «Меркурий» представила" in текст(doc)

    @pytest.mark.parametrize("название, ожидание", [
        ("Шалинский городской суд", "Шалинского городского суда"),
        ("Приморский районный суд г. Новороссийска", "Приморского районного суда г. Новороссийска"),
        ("Арбитражный суд Ростовской области", "Арбитражного суда Ростовской области"),
    ])
    def test_родительный_падеж_суда(self, gen, название, ожидание):
        assert gen._court_name_to_genitive(название) == ожидание
