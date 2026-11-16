# -*- coding: utf-8 -*-
"""Регрессии для шапок, где DOCX смешивает абзацы и таблицы."""

import os
import sys

import pytest
from docx import Document


THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(THIS, "..", "app")))

from document_analyzer import DocumentAnalyzer  # noqa: E402


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


def test_russian_standard_table_uses_principal_and_text_total(analyzer):
    rows = [
        ("Основной долг", "121125,39"),
        ("Комиссии", "0,00"),
        ("Государственная пошлина", "3735,91"),
        ("Проценты", "0,00"),
        ("Неустойка", "0,00"),
    ]

    found = analyzer._debt_amounts_from_rows(rows, "124 861,30")

    assert found["principalDebt"] == "121125,39"
    assert found["loanStateDuty17"] == "3735,91"
    assert found["totalDebt"] == "124 861,30"


def test_generic_contract_becomes_credit_only_with_its_own_credit_context(analyzer):
    text = (
        "1) Договор №6246958001 от 30.03.2025 задолженность 3000,00 руб. - "
        "сумма основного долга, 840,00 руб. - сумма процентов за пользование кредитом."
    )

    obligations = analyzer.extract_obligations(text, {})

    assert obligations[0]["obligationType"] == "Кредитный договор"


def test_legal_creditor_address_stops_before_postal_address_and_contacts(analyzer):
    raw = (
        "620000 г. Екатеринбург, ул. Мамина-Сибиряка, стр. 101, офис 5.17 "
        "Адрес почтовой корреспонденции: 620000 г. Екатеринбург, а/я 113 "
        "тел. 88005051649 Адрес эл. почты:"
    )

    assert analyzer._clean_creditor_address(raw) == (
        "620000 г. Екатеринбург, ул. Мамина-Сибиряка, стр. 101, офис 5.17"
    )


def test_numbered_creditors_split_even_when_label_is_glued_to_address(analyzer):
    text = """
Кредитор 1. ПАО МКК "Займер" ИНН: 5406836941 ОГРН: 1235400049356
630099, Новосибирская область, г. Новосибирск, д. 3Кредитор 2. АО "ПКО ЮСВ"
ИНН: 6162093144 ОГРН: 1266100008900 344101, г. Ростов-на-Дону, ул. Ленинградская, зд. 7
ЗАЯВЛЕНИЕ
о признании гражданина банкротом
"""

    creditors = analyzer._extract_sb_creditors(text)

    assert [item["name"] for item in creditors] == [
        'ПАО МКК "Займер"',
        'АО "ПКО ЮСВ"',
    ]
    assert creditors[0]["address"].endswith("д. 3")
    assert creditors[1]["inn"] == "6162093144"


def test_true_order_keeps_debtor_inn_out_of_manager_and_recovers_roles(analyzer, tmp_path):
    path = tmp_path / "roles.docx"
    doc = Document()
    doc.add_paragraph("Финансовый управляющий: Иванов Иван Иванович")
    doc.add_paragraph("Должник: ООО «РМК»")
    doc.add_paragraph("ИНН 616108241434404 Г. РОСТОВ-НА-ДОНУ, ПЕР. ПЕВЧИЙ, ЗД. 4, ОФИС 5")
    doc.add_paragraph("Кредитор: ООО «ТОРГ КУБАНЬ»")
    doc.add_paragraph("ИНН: 2370017122 353807, Краснодарский край, ул. Южная, д. 13")
    doc.add_paragraph("Представитель: Петров Петр Петрович")
    doc.save(path)
    result = {
        "fields": {"entityType": "legal", "managerInn": "6161082414"},
        "debtors": [{}],
    }

    analyzer._apply_party_requisites_true_order(result, str(path))

    fields = result["fields"]
    assert fields["inn"] == "6161082414"
    assert "managerInn" not in fields
    assert fields["applicantAddress"].startswith("34404 ")
    assert fields["creditorInn"] == "2370017122"
    assert fields["creditorAddress"].startswith("353807,")


def test_manager_address_prefers_explicit_role_over_contact_footer(analyzer, tmp_path):
    path = tmp_path / "manager.docx"
    doc = Document()
    doc.add_paragraph(
        "Финансовый управляющий:\nБородин Сергей Владимирович\n"
        "Адрес: 440026, обл. Пензенская, г. Пенза, а/я 3533\nИНН: 583716232002"
    )
    doc.add_paragraph(
        "Контактная информация для обращения Финансовых управляющих:\n"
        "Почтовый адрес: 664011, г. Иркутск, ул. Пискунова, 122/1"
    )
    doc.save(path)
    result = {"fields": {"managerAddress": "664011, г. Иркутск, ул. Пискунова, 122/1"}}

    analyzer._fill_manager_address_true_order(result, str(path))

    assert result["fields"]["managerAddress"] == (
        "440026, обл. Пензенская, г. Пенза, а/я 3533"
    )
