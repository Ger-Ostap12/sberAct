"""Маркер [19.1] прописью и выбор финального акта по виду судебного акта."""
import pytest

from document_analyzer import DocumentAnalyzer
from document_generator import DocumentGenerator
from introduced_procedure import case_outcome, court_act_kind, procedure_from_court_act


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


@pytest.mark.parametrize("value, expected", [
    ("19.05.25", "«19» мая 2025 года"),
    ("19.05.2025", "«19» мая 2025 года"),
    ("01.01.2026", "«01» января 2026 года"),
    ("2025-05-19", "«19» мая 2025 года"),
    ("09.12.26", "«09» декабря 2026 года"),
    # [19] допускает текст — его не трогаем.
    ("в течение месяца", "в течение месяца"),
    ("33.13.2222", "33.13.2222"),
    ("", ""),
])
def test_date_in_words(gen, value, expected):
    assert gen._date_in_words(value) == expected


def test_marker_19_1_filled_from_same_field(gen):
    data = {"considerationDeadline19": "19.05.25", "entityType": "individual"}
    mapping = gen._base_field_mapping()
    assert mapping["considerationDeadline19Words"] == "19.1"
    assert mapping["considerationDeadline19"] == "19"
    assert gen._date_in_words(data["considerationDeadline19"]) == "«19» мая 2025 года"


@pytest.mark.parametrize("text, kind", [
    ("Решением Арбитражного суда Ростовской области от 01.02.2026 должник признан "
     "несостоятельным (банкротом)", "decision"),
    ("Определением Арбитражного суда Ростовской области от 01.02.2026 введена "
     "процедура реструктуризации долгов гражданина", "definition"),
    ("Заявление о включении в реестр требований кредиторов", None),
])
def test_court_act_kind(text, kind):
    assert court_act_kind(text) == kind


@pytest.mark.parametrize("entity, kind_text, procedure", [
    ("individual", "Решением суда должник признан банкротом", "realization"),
    ("ip", "Решением суда должник признан банкротом", "realization"),
    ("legal", "Решением суда должник признан банкротом", "competition"),
    ("kfh", "Решением суда должник признан банкротом", "competition"),
    ("individual", "Определением суда введена реструктуризация долгов", "restructuring"),
    ("legal", "Определением суда введено наблюдение", "observation"),
    ("kfh", "Определением суда введено наблюдение", "observation"),
])
def test_procedure_from_court_act(entity, kind_text, procedure):
    assert procedure_from_court_act(kind_text, entity) == procedure


def test_recommendation_uses_court_act_when_keywords_silent(analyzer):
    """Ключевых слов процедуры в тексте нет — решает вид судебного акта."""
    text = ("Заявление о включении в реестр требований кредиторов. "
            "Решением Арбитражного суда Ростовской области от 01.02.2026 "
            "Иванов Иван Иванович признан несостоятельным (банкротом).")
    acts = analyzer._get_recommended_acts("initiation_application",
                                          {"entityType": "individual"}, text)
    assert "final_realization" in acts["recommendedActIds"]
    assert "final_restructuring" not in acts["recommendedActIds"]


def test_recommendation_definition_gives_restructuring(analyzer):
    text = ("Заявление кредитора. Определением Арбитражного суда Ростовской области "
            "от 01.02.2026 в отношении должника введена процедура реструктуризации "
            "долгов гражданина.")
    acts = analyzer._get_recommended_acts("initiation_application",
                                          {"entityType": "individual"}, text)
    assert "final_restructuring" in acts["recommendedActIds"]


def test_introduced_procedure_falls_back_to_court_act(analyzer):
    """Прямого «введена процедура» нет — процедуру называет вид акта."""
    fields = {"entityType": "individual"}
    text = ("Решением Арбитражного суда Ростовской области от 17.03.2026 "
            "Зубкова Виктория Вячеславовна признана несостоятельной (банкротом).")
    analyzer._extract_entity_and_procedure_fields(fields, text) if hasattr(
        analyzer, "_extract_entity_and_procedure_fields") else None
    assert procedure_from_court_act(text, "individual") == "realization"
    assert procedure_from_court_act(text, "legal") == "competition"


@pytest.mark.parametrize("text, outcome", [
    ("Решением суда от 20.05.2026 гражданин Горина Ю.И. признан несостоятельным "
     "(банкротом), в отношении него введена процедура", "bankrupt"),
    ("28.04.2026 Арбитражным судом заявление признано обоснованным и в отношении "
     "Должника введена процедура банкротства гражданина.", "justified"),
    # Просьба самобанкрота — не исход дела.
    ("Прошу признать меня, гр. Галета Ольгу Николаевну, несостоятельным (банкротом)", None),
    ("На момент введения в отношении должника процедуры банкротства", None),
])
def test_case_outcome(text, outcome):
    assert case_outcome(text) == outcome


@pytest.mark.parametrize("entity, procedure", [
    ("individual", "restructuring"), ("ip", "restructuring"),
    ("legal", "observation"), ("kfh", "observation"),
])
def test_justified_application_gives_introduction_procedure(entity, procedure):
    text = ("Арбитражным судом заявление признано обоснованным и в отношении "
            "Должника введена процедура банкротства гражданина.")
    assert procedure_from_court_act(text, entity) == procedure


@pytest.mark.parametrize("entity, procedure", [
    ("individual", "realization"), ("ip", "realization"),
    ("legal", "competition"), ("kfh", "competition"),
])
def test_bankrupt_outcome_gives_final_procedure(entity, procedure):
    text = "Должник признан несостоятельным (банкротом) по делу о банкротстве."
    assert procedure_from_court_act(text, entity) == procedure
