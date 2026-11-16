"""Вид денежных значений и кредитор самобанкрота на форме.

Поводы — разбор заявлений из «сгенерированные заявления» (ноябрь 2026):
сумма из таблицы приезжала без разрядных пробелов, а блок «Кредитор»
у самобанкрота оставался пустым, хотя список кредиторов разобран.
"""
import pytest
from document_analyzer import DocumentAnalyzer


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


def test_суммы_приводятся_к_одному_виду(analyzer):
    fields = {
        "principalDebt": "121125,39",
        "interest": "4480.00",
        "totalDebt": "124 861,30",
        "stateDuty": "3735,91",
        "creditorName": "АО «Банк Русский Стандарт»",
    }
    analyzer._normalize_money_fields(fields)
    assert fields["principalDebt"] == "121 125,39"
    assert fields["interest"] == "4 480,00"
    assert fields["totalDebt"] == "124 861,30"
    assert fields["stateDuty"] == "3 735,91"
    # Неденежные поля нормализация не трогает.
    assert fields["creditorName"] == "АО «Банк Русский Стандарт»"


def test_пустые_и_мусорные_суммы_не_портятся(analyzer):
    fields = {"principalDebt": "", "forfeit": "—", "totalDebt": None}
    analyzer._normalize_money_fields(fields)
    assert fields["principalDebt"] == ""
    assert fields["forfeit"] == "—"
    assert fields["totalDebt"] is None


def test_кредитор_самобанкрота_берётся_первым_из_списка():
    fields = {}
    DocumentAnalyzer._fill_creditor_from_list(fields, [
        {"name": "ООО ПКО «Коллект»", "inn": "7730233723", "ogrn": "1177746355225",
         "address": "123290, город Москва, ул. Ермакова Роща, д. 1"},
        {"name": "НАО ПКО «ПКБ»", "inn": "2723115222"},
    ])
    assert fields["creditorName"] == "ООО ПКО «Коллект»"
    assert fields["creditorInn"] == "7730233723"
    assert fields["creditorOgrn"] == "1177746355225"
    assert fields["creditorAddress"].startswith("123290")


def test_свой_кредитор_из_шапки_не_перетирается():
    fields = {"creditorName": "ПАО Сбербанк", "creditorInn": "7707083893"}
    DocumentAnalyzer._fill_creditor_from_list(fields, [{"name": "ООО ПКО «Коллект»",
                                                        "inn": "7730233723"}])
    assert fields["creditorName"] == "ПАО Сбербанк"
    assert fields["creditorInn"] == "7707083893"


def test_пустой_список_кредиторов_безопасен():
    fields = {}
    DocumentAnalyzer._fill_creditor_from_list(fields, [])
    DocumentAnalyzer._fill_creditor_from_list(fields, [{"name": "  "}])
    assert fields == {}


def test_голый_договор_повышается_до_кредитного(analyzer):
    текст = ("ЗАЯВЛЕНИЕ о включении в реестр требований кредиторов\n"
             "Должник имеет перед Заявителем непогашенные обязательства.\n"
             "Номер договора  Структура задолженности  Значение  Валюта\n"
             "ПНН438237/810/25 от 17.12.2025  Основной долг  100000,00  RUR\n")
    r = analyzer.analyze_from_text(текст)
    виды = [о.get("obligationType") for о in (r["fields"].get("obligations") or [])]
    assert виды == ["Кредитный договор"]
