# -*- coding: utf-8 -*-
"""Регрессии по новым заявлениям из ноябрьского пользовательского корпуса."""

import os
import sys

import pytest


_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from document_analyzer import DocumentAnalyzer  # noqa: E402


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


def _finances(analyzer, text):
    fields = {}
    assert analyzer._apply_prayer_finances(fields, text)
    return fields


def test_numbered_contracts_are_applied_only_as_complete_verified_set(analyzer):
    text = """ПРОШУ:
1. Признать требование с общей суммой требований в размере 12 359 820,27 руб., из них:
1.1. По Договору № A1 в размере 1 079 369.07 руб., из них:
55 710.00 российских рублей – госпошлина;
169 660.36 российских рублей – просроченные проценты;
800 000.00 российских рублей – просроченный основной долг;
33 198.71 российских рублей – неустойка за проценты;
20 800.00 российских рублей – неустойка за основной долг.
1.2. По Договору № A2 в размере 463 604.00 руб., из них:
26 838.00 российских рублей – госпошлина;
32 765.78 российских рублей – просроченные проценты;
385 277.74 российских рублей – просроченный основной долг;
3 169.43 российских рублей – неустойка за проценты;
15 553.05 российских рублей – неустойка за основной долг.
1.3. По Договору № A3 в размере 5 515 262.88 руб., из них:
30 772.45 российских рублей – госпошлина;
670 323.81 российских рублей – просроченные проценты;
4 814 166.62 российских рублей – просроченный основной долг;
0.00 российских рублей – неустойка.
1.4. По Договору № A4 в размере 5 301 584,32 руб., а именно:
- просроченный основной долг: 5 121 535,66 руб.;
- начисленные проценты: 172 788,04 руб.;
- штрафы и неустойки: 0,00 руб.;
- государственная пошлина: 7 260,62 руб.
2. Рассмотреть заявление без участия представителя.
"""
    fields = _finances(analyzer, text)
    assert fields["principalDebt"] == "11 120 980,02"
    assert fields["interest"] == "1 045 537,99"
    assert fields["forfeit"] == "72 721,19"
    assert fields["loanStateDuty17"] == "120 581,07"
    assert fields["totalDebt"] == "12 359 820,27"


def test_separate_numbered_claims_are_summed_after_each_one_balances(analyzer):
    text = """ПРОШУ:
1. Включить требования по договору A в сумме 187 586,01 руб., из них -
148 000 руб. – сумма основного долга, 39 586,01 руб. – проценты,
0 руб. – пени, 0 руб. – государственная пошлина.
2. Включить требования по договору B в сумме 75 121,4 руб., из них -
59 927,96 руб. – сумма основного долга, 13 523,44 руб. – проценты,
0 руб. – пени, 1 670 руб. – государствен-ная                 пошлина.
3. Рассмотреть заявление без участия представителя.
"""
    fields = _finances(analyzer, text)
    assert fields["principalDebt"] == "207 927,96"
    assert fields["interest"] == "53 109,45"
    assert fields["loanStateDuty17"] == "1 670,00"
    assert fields["totalDebt"] == "262 707,41"


def test_explicit_principal_in_prayer_beats_unrelated_body_invoice(analyzer):
    text = """Ранее выставлен счет на оплату электроэнергии в размере 770 000 рублей.
ПРОШУ:
Включить требования кредитора: основная задолженность в размере
9 800 000 рублей в третью очередь реестра требований кредиторов.
"""
    fields = _finances(analyzer, text)
    assert fields["principalDebt"] == "9 800 000,00"
    assert fields["loanDebt"] == "9 800 000,00"
    assert fields["totalDebt"] == "9 800 000,00"


def test_self_bankruptcy_direct_total_with_decimal_point(analyzer):
    text = (
        "По состоянию на 28 октября 2026 года сумма требований кредиторов "
        "по денежным обязательствам, которые должником не оспариваются, "
        "составляет: 920 634.63 руб."
    )
    assert analyzer._sb_total_from_text(text) == pytest.approx(920634.63)


def test_creditor_name_stops_before_unlabelled_postal_address(analyzer):
    fields = {
        "creditorName": (
            "АО «Банк Пример» 105187, Россия, г. Москва, ул. Тестовая, д. 1"
        )
    }
    analyzer._clean_creditor_artifacts(fields, "")
    assert fields["creditorName"] == "АО «Банк Пример»"

