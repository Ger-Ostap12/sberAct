"""Грамматика текстовых полей: тип значения, чужая подпись, края адреса, сверка с текстом.

Каждый класс дефекта проверяется на нескольких полях и с обеих сторон:
мусор обязан быть пойман, законное значение — остаться нетронутым.
"""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import field_grammar as FG  # noqa: E402
import patterns  # noqa: E402

PERSON_FIELDS = ["managerName", "representativeName", "spouseName", "childName_1", "mortgageDebtorName"]
NAME_FIELDS = PERSON_FIELDS + ["debtorName", "applicantName", "thirdPartyName"]
LABEL_FREE_FIELDS = NAME_FIELDS + ["creditorName", "sroName", "courtName", "birthPlace"]
ADDRESS_FIELDS = ["applicantAddress", "creditorAddress", "debtorAddress", "managerAddress"]


def _result(fields, **extra):
    return {"fields": dict(fields), "fieldIssues": [], "fieldQuality": {}, **extra}


def _issue_fields(result):
    return [i["field"] for i in result["fieldIssues"]]


@pytest.mark.parametrize("field", LABEL_FREE_FIELDS)
@pytest.mark.parametrize("tail", [
    " адрес:", " Адрес: 344000, г. Ростов-на-Дону", " ИНН 616506982877", " Дата рождения 31.12.1982",
    " Адрес регистрации", " СНИЛС: 158-801-520 75", " Тел.: 8 800 511 96 21", " Должник: Петров",
])
def test_foreign_label_is_cut_from_any_text_field(field, tail):
    result = _result({field: "Иванов Иван Иванович" + tail})
    FG.finalize_result(result)
    assert result["fields"][field] == "Иванов Иван Иванович"
    assert field in _issue_fields(result)


@pytest.mark.parametrize("value", [
    "ООО «Адрес-Сервис»",
    "ООО ПКО «Агентство Судебного Взыскания»",
    "ФНС России в лице Межрайонной ИФНС России № 26 по Ростовской области",
    "Ассоциация «Саморегулируемая организация арбитражных управляющих «Меркурий»",
    "АО «Кредитор и партнёры»",
])
def test_legitimate_org_name_is_not_cut(value):
    result = _result({"creditorName": value})
    FG.finalize_result(result)
    assert result["fields"]["creditorName"] == value
    assert result["fieldIssues"] == []


@pytest.mark.parametrize("value,expected", [
    ("АО «КОНЦЕРН «САРМАТ» (заемщик)»", "АО «КОНЦЕРН «САРМАТ»»"),
    ("ООО «Колор» (должник)", "ООО «Колор»"),
    ("Иванов Иван Иванович (поручитель)", "Иванов Иван Иванович"),
])
def test_party_role_note_cut_from_name(value, expected):
    """Роль стороны в скобках — пометка документа, в акт идёт только имя."""
    result = _result({"debtorName": value})
    FG.finalize_result(result)
    assert result["fields"]["debtorName"] == expected


@pytest.mark.parametrize("value", [
    "ООО «Заемщик»",
    "АО «Кредитор и партнёры»",
    "ООО «Колор» (сокращённое наименование в середине) и ещё текст",
])
def test_role_word_inside_name_kept(value):
    result = _result({"debtorName": value})
    FG.finalize_result(result)
    assert result["fields"]["debtorName"] == value


@pytest.mark.parametrize("value,expected", [
    ("12/07/2014", "12.07.2014"),
    ("12-07-2014", "12.07.2014"),
    ("1.7.2014", "01.07.2014"),
    ("12.07.2014, 1/8/2015", "12.07.2014, 01.08.2015"),
    ("12.07.2014", "12.07.2014"),
])
def test_date_separators_canonical(value, expected):
    """Косую черту и дефис ставят конвертеры: это та же дата, что с точками."""
    result = _result({"contractDate": value})
    FG.finalize_result(result)
    assert result["fields"]["contractDate"] == expected
    assert result["fieldIssues"] == []


@pytest.mark.parametrize("value", ["32.07.2014", "12.13.2014"])
def test_impossible_date_still_flagged(value):
    result = _result({"contractDate": value})
    FG.finalize_result(result)
    assert _issue_fields(result) == ["contractDate"]


def test_value_that_is_only_a_label_is_cleared():
    result = _result({"managerName": "Иванов Иван Иванович", "birthPlace": "г. Батайск паспорт: серия 60 13"})
    FG.finalize_result(result)
    assert result["fields"]["birthPlace"] == "г. Батайск"


@pytest.mark.parametrize("value", [
    "Иванов Иван Иванович", "ИВАНОВ ИВАН ИВАНОВИЧ", "Баркова К.С.", "Карпенко Е.А", "П.Ф.Рець",
    "Сираев Э.Р.", "Джаиев Фируддин Икрам оглы", "Тарасенко (Матвеенко) Ольга Анатольевна",
    "Салтыков-Щедрин Михаил Евграфович", "Ким Клим",
])
def test_person_grammar_accepts_real_names(value):
    assert FG.check_text_value("managerName", value) is None


@pytest.mark.parametrize("value", [
    "Иванов", "имеет неисполненные денежные", "Иванов Иван Иванович 1980", "ФИНАНСОВЫЙ",
    "Иванов Иван Иванович проживающий по адресу город",
])
def test_person_grammar_rejects_non_names(value):
    assert FG.check_text_value("managerName", value)


@pytest.mark.parametrize("field", ["contractDate", "birthDate", "courtDecisionDate", "childBirthDate_2"])
@pytest.mark.parametrize("value,bad", [
    ("01.02.2026", False), ("01.02.2026, 15.03.2025", False),
    ("20,04,2026", True), ("18 апреля 2014", True), ("«23» января 2025", True), ("31.02.2026", True),
])
def test_date_grammar(field, value, bad):
    assert bool(FG.check_text_value(field, value)) is bad


@pytest.mark.parametrize("value,bad", [
    ("А53-37583/2025", False), ("A53-1/2026", False), ("2-253/2026", False), ("2а-17/2025", False),
    ("2-3-2444/2025", False), ("М-112/2026", False),
    ("от 12.01.2026", True), ("А53-37583", True), ("дело о банкротстве", True),
])
def test_case_number_grammar(value, bad):
    assert bool(FG.check_text_value("caseNumber", value)) is bad


@pytest.mark.parametrize("field,value,bad", [
    ("passportSeries", "6013", False), ("passportSeries", "60 13", False), ("passportSeries", "601", True),
    ("passportNumber", "388277", False), ("passportNumber", "38827", True),
    ("creditInterestRate", "5,7", False), ("creditInterestRate", "15", False),
    ("creditInterestRate", "5.70", False), ("creditInterestRate", "360", True),
    ("creditInterestRate", "годовых", True),
])
def test_passport_and_percent_grammar(field, value, bad):
    assert bool(FG.check_text_value(field, value)) is bad


@pytest.mark.parametrize("raw,kept", [
    ("1054603, 2913650, заключен, 99ТКПР23050800169728", "1054603, 2913650, 99ТКПР23050800169728"),
    ("Структура, ПНН438237/810/25", "ПНН438237/810/25"),
    ("KK-7779566277817, 59742084-ДО-РОС-23, цессии", "KK-7779566277817, 59742084-ДО-РОС-23"),
])
def test_words_are_dropped_from_contract_number_list(raw, kept):
    result = _result({"contractNumber": raw})
    FG.finalize_result(result)
    assert result["fields"]["contractNumber"] == kept
    assert "contractNumber" in _issue_fields(result)


@pytest.mark.parametrize("raw", ["займа", "ами", "заключен"])
def test_contract_number_of_words_only_is_cleared(raw):
    result = _result({"contractNumber": raw})
    FG.finalize_result(result)
    assert "contractNumber" not in result["fields"]
    assert result["fieldIssues"][0]["cleared"] is True


def test_real_contract_numbers_are_untouched():
    raw = "89099-317981, 0004491788/13/06/24, 99ТКПР23050800169728"
    result = _result({"contractNumber": raw})
    FG.finalize_result(result)
    assert result["fields"]["contractNumber"] == raw
    assert result["fieldIssues"] == []


@pytest.mark.parametrize("text,expected", [
    ("Указанный договор заключен в результате публичной оферты. Кредитный договор № 1054603 от 22.04.2024", "1054603"),
    ("договор цессии. По условиям договор № ПНН438237/810/25 заключён", "ПНН438237/810/25"),
])
def test_contract_number_patterns_skip_word_after_dogovor(text, expected):
    """Идём по настоящему списку паттернов в их порядке: первый совпавший и есть номер."""
    specs = [spec for group in patterns.build_patterns().values() for spec in group
             if spec["name"] == "contractNumber"]
    assert specs
    for spec in specs:
        found = next((m for m in (patterns.search(p, text) for p in spec["patterns"]) if m), None)
        assert found is not None and found.group(1) == expected


def test_placeholders_do_not_survive_in_obligation_cards():
    cards = [
        {"contractNumber": "6168086464-23-5П02", "contractDate": "Не указана"},
        {"contractNumber": "Договор_13", "contractDate": "03.03.2022"},
        {"contractNumber": "цессии", "contractDate": "01.01.2024"},
        {"contractNumber": "254742", "contractDate": "09.02.2023"},
    ]
    result = _result({"obligations": cards}, obligations=cards)
    FG.finalize_result(result)
    assert [c["contractDate"] for c in cards] == ["", "03.03.2022", "01.01.2024", "09.02.2023"]
    assert [c["contractNumber"] for c in cards] == ["6168086464-23-5П02", "", "", "254742"]
    assert _issue_fields(result) == [
        "obligations[0].contractDate", "obligations[1].contractNumber", "obligations[2].contractNumber"]


@pytest.mark.parametrize("raw,clean", [
    ("400137, г. Волгоград, а/я 29 9621 AUEJ0C", "400137, г. Волгоград, а/я 29"),
    ("191024, г Санкт-Петербург, пр-кт Невский, д 148, литер А 9621 ATNJLP",
     "191024, г Санкт-Петербург, пр-кт Невский, д 148, литер А"),
    ("350007,г. Краснодар, а/я 6008 2312250225", "350007,г. Краснодар, а/я 6008"),
    ("местонахождения: 127287, г. Москва, Ул. 2-я Хуторская, д.38А, стр. 26",
     "127287, г. Москва, Ул. 2-я Хуторская, д.38А, стр. 26"),
    ("по месту жительства: 346496, Ростовская область, хутор Яново-Грушевский, ул Крестьянская, д 15, кв 2)",
     "346496, Ростовская область, хутор Яново-Грушевский, ул Крестьянская, д 15, кв 2"),
    ("юридический: 121096, Москва г, ул. Василисы Кожиной, дом № 1, офис Д13",
     "121096, Москва г, ул. Василисы Кожиной, дом № 1, офис Д13"),
    ("650903, г. Кемерово, ул. Советская, д. 4, кв. 57) - член Ассоциации профессиональных",
     "650903, г. Кемерово, ул. Советская, д. 4, кв. 57"),
    ("195277, г. Санкт- Петербург, пр. Большой Сампсониевский, д. 28, оф. 642, ООО \"ПКО \"АСВ\"",
     "195277, г. Санкт-Петербург, пр. Большой Сампсониевский, д. 28, оф. 642"),
    ("117420, г. Москва, ул. Намёткина, д. 15, ком. 01- 06", "117420, г. Москва, ул. Намёткина, д. 15, ком. 01-06"),
    ("344034, г. Ростов-на-Дону, Портовая ул. д. 193, офис 310 ОООМКК «Корона» ИНН 1909001476 ОГРН 1121902000879",
     "344034, г. Ростов-на-Дону, Портовая ул. д. 193, офис 310"),
])
def test_address_edges_are_cleaned(raw, clean):
    assert FG.clean_address_edges(raw) == clean


@pytest.mark.parametrize("value", [
    "344002, Ростов-на-Дону г, Социалистическая ул, 96-98",
    "ул. Станиславского, д. 1д, г. Батайск, 346880",
    "127247, Москва, а/я 3",
    "г. Москва: ул. Вавилова, д. 19",
    "353907, г. Новороссийск, ул. Индустриальная, д. 4 А",
    "Краснодарский край, г. Новороссийск, тер. СНТ «Ромашка», д. 57",
    "117312, г. Москва, ул. Вавилова, д. 19 (БЦ «Президент Плаза»)",
    "пер Рязанова, 31, х Елкин, Багаевский р-н, ,346621",
])
def test_legitimate_address_is_untouched(value):
    assert FG.clean_address_edges(value) == value


@pytest.mark.parametrize("field", ADDRESS_FIELDS)
def test_address_cleanup_applies_to_every_address_field_and_card(field):
    raw = "местонахождения: 400137, г. Волгоград, а/я 29 9621 AUEJ0C"
    cards = [{"name": "Иванов Иван Иванович", "address": raw}]
    result = _result({field: raw}, debtors=cards, creditors=[dict(cards[0])])
    FG.finalize_result(result)
    assert result["fields"][field] == "400137, г. Волгоград, а/я 29"
    assert result["debtors"][0]["address"] == "400137, г. Волгоград, а/я 29"
    assert result["creditors"][0]["address"] == "400137, г. Волгоград, а/я 29"


@pytest.mark.parametrize("raw,clean", [
    ("АКЦИОНЕРНОЕ ОБЩЕСТВО «АЛЬФА-БАНК» (АО \"АЛЬФА-БАНК\")", "АКЦИОНЕРНОЕ ОБЩЕСТВО «АЛЬФА-БАНК»"),
    ("Общество с ограниченной ответственностью «Агентство» (сокращено ООО «ПКО «АСВ»)",
     "Общество с ограниченной ответственностью «Агентство»"),
    ("ПАО «Банк» (далее – Банк)", "ПАО «Банк»"),
    ("Банк ВТБ (ПАО)", "Банк ВТБ (ПАО)"),
    ("ООО «Ромашка» (г. Ростов-на-Дону)", "ООО «Ромашка» (г. Ростов-на-Дону)"),
])
def test_org_short_name_tail(raw, clean):
    assert FG.clean_org_short_tail(raw) == clean


SOURCE = (
    "Должник: ДЖАИЕВ ФИРУДДИН ИКРАМ ОГЛЫ Место рождения: С. Талалар\n"
    "Финансовый управляющий: Андреева Оксана Георгиевна Адрес для корреспонденции: 400137\n"
    "супруга Мамедова Лейла Расим кызы, дочь Петрова Анна\n"
)


@pytest.mark.parametrize("field", ["debtorName", "applicantName"])
def test_patronymic_particle_is_restored_from_source(field):
    cards = [{"name": "ДЖАИЕВ ФИРУДДИН ИКРАМ", "address": ""}]
    result = _result({field: "ДЖАИЕВ ФИРУДДИН ИКРАМ"}, debtors=cards)
    changed = FG.finalize_result(result, SOURCE)
    assert result["fields"][field] == "ДЖАИЕВ ФИРУДДИН ИКРАМ ОГЛЫ"
    assert result["debtors"][0]["name"] == "ДЖАИЕВ ФИРУДДИН ИКРАМ ОГЛЫ"
    assert changed == [field]


def test_particle_keeps_the_case_style_of_the_name():
    assert FG.extend_name_by_source("Мамедова Лейла Расим", SOURCE) == "Мамедова Лейла Расим кызы"


def test_full_name_is_not_extended_by_next_word():
    assert FG.extend_name_by_source("Андреева Оксана Георгиевна", SOURCE) == "Андреева Оксана Георгиевна"


def test_two_word_name_followed_by_patronymic_is_flagged():
    result = _result({"managerName": "Андреева Оксана"})
    FG.finalize_result(result, SOURCE)
    assert result["fields"]["managerName"] == "Андреева Оксана"
    assert "Георгиевна" in result["fieldIssues"][0]["reason"]


def test_two_word_name_without_patronymic_in_source_is_silent():
    result = _result({"managerName": "Петрова Анна"})
    FG.finalize_result(result, SOURCE)
    assert result["fieldIssues"] == []


def test_finalize_is_idempotent():
    cards = [{"contractNumber": "Договор_3", "contractDate": "Не указана"}]
    result = _result(
        {"managerName": "Иванов Иван Иванович адрес:", "managerAddress": "юридический: 400137, г. Волгоград, а/я 29",
         "contractNumber": "заключен, 123", "contractDate": "20,04,2026", "obligations": cards},
        obligations=cards,
    )
    FG.finalize_result(result, SOURCE)
    import copy
    first = copy.deepcopy(result)
    FG.finalize_result(result, SOURCE)
    assert result == first


def test_issue_lands_in_quality_as_low():
    result = _result({"contractDate": "20,04,2026"})
    FG.finalize_result(result)
    assert result["fieldQuality"]["contractDate"]["level"] == "low"
    assert result["fieldIssues"][0]["cleared"] is False


def test_clean_result_gets_no_issues():
    fields = {
        "debtorName": "Иванов Иван Иванович", "managerName": "Лизогуб Анна Сергеевна",
        "creditorName": "ПАО Сбербанк", "courtName": "Арбитражный суд Ростовской области",
        "contractNumber": "89099-317981", "contractDate": "26.01.2024", "caseNumber": "А53-37583/2025",
        "birthPlace": "г. Ростов-на-Дону", "creditorAddress": "117312, г. Москва, ул. Вавилова, д. 19",
        "passportSeries": "6013", "passportNumber": "388277", "creditInterestRate": "5,7",
    }
    result = _result(fields)
    FG.finalize_result(result)
    assert result["fields"] == fields
    assert result["fieldIssues"] == []
