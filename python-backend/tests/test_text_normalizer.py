"""Канонизация формы текста: кавычки, тире, дата, валюта."""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import text_normalizer as TN  # noqa: E402


@pytest.mark.parametrize("src,expected", [
    ('ООО "КОЛОР"', "ООО «КОЛОР»"),
    ("ООО “КОЛОР”", "ООО «КОЛОР»"),
    ("ООО „КОЛОР“", "ООО «КОЛОР»"),
    ('ПАО "Банк ПСБ" и АО "Тбанк"', "ПАО «Банк ПСБ» и АО «Тбанк»"),
    ('("Альфа-Банк")', "(«Альфа-Банк»)"),
    ('ООО "Колор", далее', "ООО «Колор», далее"),
    ('АО "КОНЦЕРН "САРМАТ"', "АО «КОНЦЕРН «САРМАТ»"),
    ('ООО"КОЛОР"', "ООО«КОЛОР»"),
    ('«Об ипотеке (залоге недвижимости)" далее', "«Об ипотеке (залоге недвижимости)» далее"),
])
def test_quotes_become_guillemets(src, expected):
    assert TN.canonical_quotes(src) == expected


@pytest.mark.parametrize("src", [
    "346611,РОССИЯ,Ростовская обл,„,Багаевская ст-ца,67",
    'строка с одной " кавычкой между пробелами',
    "346500,Ростовская обл„Шахты г. Советская ул,134а",
])
def test_undecidable_quote_left_as_is(src):
    """Между не-буквами сторону определить нечем: мусорный адрес не трогаем."""
    assert TN.canonical_quotes(src) == src


def test_already_canonical_unchanged():
    text = "ООО «КОЛОР» и АО «Тбанк»"
    assert TN.canonical_quotes(text) == text


@pytest.mark.parametrize("src,expected", [
    ("сумма − 100 руб", "сумма - 100 руб"),
    ("Ростов‐на‑Дону", "Ростов-на-Дону"),
    ("основной долг ― 100 руб", "основной долг — 100 руб"),
])
def test_dash_lookalikes_canonical(src, expected):
    assert TN.canonical_dashes(src) == expected


def test_real_dashes_kept():
    text = "долг – 100 руб, пошлина — 10 руб, Ростов-на-Дону"
    assert TN.canonical_dashes(text) == text


@pytest.mark.parametrize("src,expected", [
    ("договор № 1234/56 от 12/07/2014.", "договор № 1234/56 от 12.07.2014."),
    ("от 12-07-2014", "от 12.07.2014"),
    ("с 01/02/2020 по 03/04/2021", "с 01.02.2020 по 03.04.2021"),
    ("заключен 1/2/2020", "заключен 01.02.2020"),
    ("Дата рождения: 12/07/1980", "Дата рождения: 12.07.1980"),
    ("Дата государственной регистрации: 20/06/1991",
     "Дата государственной регистрации: 20.06.1991"),
    ("12/07/1980 года рождения", "12.07.1980 года рождения"),
    ("составлен 05/11/2026 г.", "составлен 05.11.2026 г."),
    ("от12/07/2014", "от12.07.2014"),
])
def test_date_separator_canonical_in_context(src, expected):
    assert TN.canonical_form(src) == expected


@pytest.mark.parametrize("src", [
    "договор № 23/07/2014",
    "пункт 1/2/2020 договора",
    "п. 1/2/2020 договора",
    "по делу 1/2/2020",
    "от 45/07/2014",
    "счёт 40817/810/2014",
    "судебный приказ № 2-3-2444/2025",
    "от 12/07/2444",
    "запись ЕГРН 59/678/6420",
    "производство 211570/24/61065-ИП",
])
def test_date_separator_kept_without_context(src):
    """Номер от даты отличает «№» и слово-номер: такое написание не трогаем."""
    assert TN.canonical_form(src) == src


@pytest.mark.parametrize("src,expected", [
    ("\t20/10/2024\n", "\t20.10.2024\n"),
    ("Кравцова Алина Викторовна\n08/05/1995\nИНН 616809024129",
     "Кравцова Алина Викторовна\n08.05.1995\nИНН 616809024129"),
    ("возбуждено исполнительное производство № 85849/25/61065-ИП от 13/04/2025 г.",
     "возбуждено исполнительное производство № 85849/25/61065-ИП от 13.04.2025 г."),
    ("умер 13/05/2015", "умер 13.05.2015"),
])
def test_date_alone_in_cell_becomes_dotted(src, expected):
    """Дата отдельным значением в ячейке: датного слова рядом нет, но это дата."""
    assert TN.canonical_form(src) == expected


@pytest.mark.parametrize("src,expected", [
    ("1234.12 ₽", "1234.12 руб."),
    ("задолженность 150 000,00₽", "задолженность 150 000,00 руб."),
    ("1234.12 ₽ руб", "1234.12 ₽ руб"),
])
def test_ruble_sign_becomes_word(src, expected):
    """Пару «₽ руб» разбирает money_utils, одинокий значок — здесь."""
    assert TN.canonical_currency(src) == expected


def test_canonical_form_applies_all_rules():
    assert (TN.canonical_form('ООО "Колор", договор от 1/2/2020 − 100 руб')
            == "ООО «Колор», договор от 01.02.2020 - 100 руб")


def test_empty_text_survives():
    assert TN.canonical_form("") == ""
