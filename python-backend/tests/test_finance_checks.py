"""Перекрёстные проверки сумм, дат и сторон: объявленный итог и пометки.

Каждый класс проверяется с обеих сторон: расхождение обязано быть найдено,
согласованный результат — остаться без пометок.
"""
import os
import sys
from datetime import date

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import finance_checks as FC  # noqa: E402

TODAY = date(2026, 11, 16)

ПРОСЬБА = ("Сумма требований: 1 426 188,65руб. Госпошлина: 23 542 руб.\n"
           "ПРОСИТ СУД: 1. Включить требования в третью очередь реестра требований "
           "кредиторов в размере 1 426 188,65 руб., из которых: 1 039 411,92 руб. – "
           "основной долг; 361 413,26 руб. – проценты; 14 457,47 руб. – неустойка; "
           "10 906,00 руб. – госпошлина.")


def _result(fields, **extra):
    return {"fields": dict(fields), "fieldIssues": [], "fieldQuality": {}, **extra}


def _reasons(result, text="", today=TODAY):
    return [(i.field, i.reason) for i in FC.check(result, text, today)]


def _fields(reasons):
    return [f for f, _ in reasons]


@pytest.mark.parametrize("text,expected", [
    ("Сумма требований: 1 426 188,65руб.", [1426188.65]),
    ("Размер требований: 545 418,01 рублей", [545418.01]),
    ("с общей суммой требований в размере 936 023,39 руб.", [936023.39]),
    ("задолженности в общем размере 1 769 806.59 рублей", [1769806.59]),
    ("с суммой требований 1 млрд рублей оставлено без движения", []),
    ("в общем размере 100 % годовых", []),
])
def test_declared_totals(text, expected):
    assert FC.declared_totals(text) == expected


def test_declared_total_replaces_computed_when_parts_confirm_it():
    """Разбивка в сумме даёт объявленное число — объявленному и верим."""
    fields = {"totalDebt": "929 006,36", "debtAmount": "1 356 000,00",
              "requirementsSum": "936 023,39", "principalDebt": "873 306,77",
              "interest": "55 699,59", "forfeit": "0,00", "loanStateDuty17": "7 017,03"}
    text = "с общей суммой требований в размере 936 023,39 руб."
    assert FC.apply_declared_total(fields, text) == "936 023,39"
    assert fields["totalDebt"] == fields["debtAmount"] == "936 023,39"


def test_claim_sum_follows_the_declared_amount():
    """Шапка называет размер требования — он и есть «сумма требований»."""
    fields = {"totalDebt": "545 418,01", "requirementsSum": "218 897,30",
              "principalDebt": "505 750,27", "interest": "39 667,74"}
    FC.apply_declared_total(fields, "Размер требований: 545 418,01 рублей")
    assert fields["requirementsSum"] == "545 418,01"


def test_claim_sum_is_kept_when_the_document_declares_nothing():
    """У ФНС «сумма требований» — подытог очереди, а не весь долг."""
    fields = {"totalDebt": "71 145 066,58", "requirementsSum": "104 786,66"}
    FC.apply_declared_total(fields, "задолженность по обязательным платежам второй очереди")
    assert fields["requirementsSum"] == "104 786,66"


def test_declared_total_is_not_applied_without_arithmetic_proof():
    fields = {"totalDebt": "198 017,98", "principalDebt": "148 508,59",
              "interest": "46 179,54", "forfeit": "1 771,85"}
    text = "Сумма требований: 1 426 188,65 руб."
    assert FC.apply_declared_total(fields, text) is None
    assert fields["totalDebt"] == "198 017,98"


def test_declared_total_is_idempotent():
    fields = {"totalDebt": "929 006,36", "principalDebt": "873 306,77",
              "interest": "55 699,59", "loanStateDuty17": "7 017,03"}
    text = "общая сумма требований в размере 936 023,39 руб."
    assert FC.apply_declared_total(fields, text) == "936 023,39"
    assert FC.apply_declared_total(fields, text) is None


ВТБ_ТЕЛО = ("Должником нарушены условия Кредитного договора в части возврата суммы "
            "задолженности в общем размере 1 769 806.59 рублей, из которых: \n"
            "1 535 538.33 рублей – просроченный Основной долг; \n"
            "224 748.55 рублей – просроченные проценты; \n8 700.61 рублей – пени; \n"
            "819.10 рублей – пени на просроченный долг.\nНа текущий момент обязательства\n"
            "ПРОШУ: 1. Включить требования в реестр в общем размере 1 769 806.59 рублей "
            "(Один миллион), из которых:– 1 760 286.88 руб. – основной долг (кредит, проценты); "
            "– 9 519.71 руб. – неустойка;")


def _втб_поля():
    return {"totalDebt": "1 769 806,59", "principalDebt": "1 760 286,88",
            "principalDebt13": "1 760 286,88", "interest": "0,00", "interest14": "0,00",
            "forfeit": "9 519,71"}


def test_itemised_breakdown_wins_over_the_lumped_request():
    """«Основной долг (кредит, проценты)» в просьбе, раздельно — в теле."""
    result = _result(_втб_поля(), financeBreakdown={"principalDebt": ["1 760 286,88"]})
    assert FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО) == "1 535 538,33"
    assert result["fields"]["principalDebt"] == result["fields"]["principalDebt13"] == "1 535 538,33"
    assert result["fields"]["interest"] == result["fields"]["interest14"] == "224 748,55"
    assert result["fields"]["totalDebt"] == "1 769 806,59"
    assert result["financeBreakdown"]["interest"] == ["224 748,55"]


def test_split_leaves_no_flag_behind():
    result = _result(_втб_поля(), financeBreakdown={"principalDebt": ["1 760 286,88"]})
    FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО)
    assert _reasons(result, ВТБ_ТЕЛО) == []


def test_split_is_idempotent():
    result = _result(_втб_поля(), financeBreakdown={"principalDebt": ["1 760 286,88"]})
    assert FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО) == "1 535 538,33"
    assert FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО) is None


def test_split_requires_the_parts_to_add_up_to_the_lumped_value():
    """Разбивка из чужого блока не должна подменять долг."""
    fields = _втб_поля()
    fields["principalDebt"] = fields["principalDebt13"] = "999 999,00"
    result = _result(fields)
    assert FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО) is None
    assert result["fields"]["principalDebt"] == "999 999,00"


def test_split_is_not_applied_when_interest_is_already_known():
    fields = _втб_поля()
    fields["interest"] = fields["interest14"] = "100,00"
    result = _result(fields)
    assert FC.prefer_itemised_breakdown(result, ВТБ_ТЕЛО) is None


def test_split_is_not_applied_without_the_lumped_label():
    text = ВТБ_ТЕЛО.replace("основной долг (кредит, проценты)", "основной долг")
    assert FC.prefer_itemised_breakdown(_result(_втб_поля()), text) is None


def test_part_taken_for_the_whole_is_flagged():
    result = _result({"totalDebt": "198 017,98", "principalDebt": "148 508,59",
                      "interest": "46 179,54", "forfeit": "1 771,85",
                      "loanStateDuty17": "1 558,00"})
    assert ("totalDebt", f"{FC.TOTAL_MISMATCH_REASON}: 1 426 188,65") in _reasons(result, ПРОСЬБА)


def test_total_above_a_per_contract_declared_amount_is_silent():
    """«в общем размере» документ пишет и про отдельный договор."""
    text = ("по кредитному договору в общем размере 16 874.07 рублей, из которых: ... "
            "в общем размере 288 639.28 рублей")
    result = _result({"totalDebt": "305 513,35", "principalDebt": "304 202,60",
                      "forfeit": "1 310,75"})
    assert _reasons(result, text) == []


def test_total_that_does_not_equal_its_parts_is_flagged():
    result = _result({"totalDebt": "500 000,00", "principalDebt": "148 508,59",
                      "interest": "46 179,54"})
    assert ("totalDebt", f"{FC.PARTS_MISMATCH_REASON}: 194 688,13") in _reasons(result)


@pytest.mark.parametrize("duty_field", ["loanStateDuty17", "penalty0071"])
def test_duty_inside_the_claim_counts_both_ways(duty_field):
    """Пошлина внутри требования то входит в итог, то нет — обе формы законны."""
    base = {"principalDebt": "100 000,00", "interest": "10 000,00", duty_field: "5 000,00"}
    assert _reasons(_result({**base, "totalDebt": "110 000,00"})) == []
    assert _reasons(_result({**base, "totalDebt": "115 000,00"})) == []


def test_debt_amount_out_of_sync_with_total_is_flagged():
    result = _result({"totalDebt": "929 006,36", "debtAmount": "1 356 000,00",
                      "principalDebt": "873 306,77", "interest": "55 699,59"})
    assert "debtAmount" in _fields(_reasons(result))


def test_breakdown_that_does_not_add_up_is_flagged():
    result = _result({"totalDebt": "100 000,00", "principalDebt": "100 000,00",
                      "interest": "0,00"},
                     financeBreakdown={"principalDebt": ["60 000,00", "30 000,00"]})
    assert ("principalDebt", f"{FC.BREAKDOWN_MISMATCH_REASON}: 90 000,00") in _reasons(result)


def test_matching_breakdown_is_silent():
    result = _result({"totalDebt": "100 000,00", "principalDebt": "100 000,00"},
                     financeBreakdown={"principalDebt": ["60 000,00", "40 000,00"]})
    assert _reasons(result) == []


def test_card_amounts_that_do_not_add_up_to_the_total_are_flagged():
    cards = [{"amount": "100 000,00"}, {"amount": "150 000,00"}]
    result = _result({"totalDebt": "500 000,00", "principalDebt": "500 000,00"},
                     obligations=cards)
    assert ("obligations", f"{FC.CARDS_MISMATCH_REASON}: 250 000,00") in _reasons(result)


def test_card_amounts_adding_up_are_silent():
    cards = [{"amount": "100 000,00"}, {"amount": "150 000,00"}]
    result = _result({"totalDebt": "250 000,00", "principalDebt": "250 000,00"},
                     obligations=cards)
    assert _reasons(result) == []


def test_principal_named_together_with_interest_is_flagged():
    text = "из которых: 1 760 286.88 руб. – основной долг (кредит, проценты); 9 519.71 руб. – неустойка"
    result = _result({"totalDebt": "1 769 806,59", "principalDebt": "1 760 286,88",
                      "forfeit": "9 519,71"})
    assert ("principalDebt", FC.LUMPED_PRINCIPAL_REASON) in _reasons(result, text)


def test_interest_present_means_the_split_is_not_lumped():
    text = "основной долг (кредит, проценты)"
    result = _result({"principalDebt": "100,00", "interest": "10,00"})
    assert "principalDebt" not in _fields(_reasons(result, text))


def test_prose_about_penalty_is_not_a_lumped_label():
    text = "на сумму основного долга и процентов начислена неустойка в общем размере 100 руб."
    result = _result({"principalDebt": "100,00"})
    assert "principalDebt" not in _fields(_reasons(result, text))


@pytest.mark.parametrize("fields,field", [
    ({"contractDate": "01.02.2026", "courtDecisionDate": "01.01.2026"}, "contractDate"),
    ({"contractDate": "01.02.2026", "applicationDate": "01.01.2026"}, "contractDate"),
    ({"courtDecisionDate": "01.02.2026", "messageDate": "01.01.2026"}, "courtDecisionDate"),
    ({"priorDecisionDate": "01.02.2026", "applicationDate": "01.01.2026"}, "priorDecisionDate"),
])
def test_dates_out_of_order_are_flagged(fields, field):
    assert field in _fields(_reasons(_result(fields)))


def test_dates_in_order_are_silent():
    assert _reasons(_result({"contractDate": "26.01.2024", "courtDecisionDate": "16.10.2024",
                             "messageDate": "13.12.2025", "applicationDate": "04.06.2026"})) == []


def test_earliest_contract_date_decides_the_order():
    """Несколько договоров: сравниваем самый ранний, иначе ложная тревога."""
    assert _reasons(_result({"contractDate": "26.01.2024, 19.06.2024",
                             "courtDecisionDate": "01.03.2024"})) == []


def test_minor_debtor_is_flagged():
    assert "birthDate" in _fields(_reasons(_result({"birthDate": "11.10.2021"},
                                                   debtors=[{"name": "Иванов"}])))


def test_minor_among_several_debtors_is_silent():
    """Солидарное дело: несовершеннолетний созаёмщик — законное положение."""
    result = _result({"birthDate": "22.08.1989, 11.10.2021"},
                     debtors=[{"name": "Первый"}, {"name": "Второй"}])
    assert "birthDate" not in _fields(_reasons(result))


@pytest.mark.parametrize("field", ["creditorInn", "managerInn"])
def test_party_inn_equal_to_debtor_inn_is_flagged(field):
    result = _result({"inn": "6150094680", field: "6150094680"})
    assert field in _fields(_reasons(result))


def test_different_party_inns_are_silent():
    assert _reasons(_result({"inn": "6150094680", "creditorInn": "9703026898"})) == []


def test_procedure_out_of_sync_with_the_introduced_one_is_flagged():
    result = _result({"procedureType": "observation", "introducedProcedure": "competition"})
    assert "procedureType" in _fields(_reasons(result))


def test_consistent_result_gets_no_flags():
    fields = {"totalDebt": "1 426 188,65", "debtAmount": "1 426 188,65",
              "requirementsSum": "1 426 188,65", "principalDebt": "1 039 411,92",
              "interest": "361 413,26", "forfeit": "14 457,47",
              "loanStateDuty17": "10 906,00", "stateDuty": "23 542,00",
              "contractDate": "15.05.2023", "courtDecisionDate": "02.12.2025",
              "inn": "311700792492", "creditorInn": "7707083893",
              "procedureType": "realization", "introducedProcedure": "realization"}
    assert _reasons(_result(fields), ПРОСЬБА) == []
