"""Разбор ответа модели: что принимается, что чинится, что обнуляется.

Код общий для бенчмарка и прода, но тестами покрыт не был: ветки чинились
«по месту» на прогонах. Тесты закрепляют поведение перед переносом кода.
"""
import os
import sys

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from llm import parsing  # noqa: E402


def test_объект_из_markdown_обёртки():
    ответ = 'Вот результат:\n```json\n{"inn": "7707083893"}\n```\nготово'
    assert parsing.extract_json(ответ) == {"inn": "7707083893"}


def test_нет_объекта_это_none():
    assert parsing.extract_json("модель отказалась отвечать") is None
    assert parsing.extract_json("") is None
    assert parsing.extract_json(None) is None


def test_вложенные_кавычки_в_значении_чинятся():
    # Реальная причина «невалидных JSON» на df_v3: название в несколько уровней
    # кавычек. Чинится построчно, весь текст между крайними кавычками — значение.
    ответ = "\n".join([
        "{",
        '  "sro": "Союз "СРО "Гильдия""",',
        '  "inn": "7707083893"',
        "}",
    ])
    разбор = parsing.extract_json(ответ)
    assert разбор["inn"] == "7707083893"
    assert разбор["sro"].startswith("Союз")


def test_неверный_escape_символ_чинится():
    # OCR-артефакт «а/я» → «а\я» давал невалидный escape и терял весь ответ.
    ответ = """{
  "path": "а\\я 15"
}"""
    assert parsing.extract_json(ответ) == {"path": "а\\я 15"}


def test_неисправимый_объект_это_none():
    assert parsing.extract_json("{этого не починить") is None


def test_массив_верхнего_уровня():
    assert parsing.extract_json_array('ответ: [{"a": 1}, {"a": 2}]') == [{"a": 1}, {"a": 2}]
    assert parsing.extract_json_array("нет массива") is None
    assert parsing.extract_json_array("[не массив") is None


def test_утечка_примера_обнуляется_в_словаре():
    разбор = {"court": {"name": "Арбитражный суд ПРИМЕР"}}
    обнулено = parsing.check_leak(разбор, {"court.name": {"Арбитражный суд ПРИМЕР"}})
    assert обнулено == 1
    assert разбор["court"]["name"] == ""


def test_утечка_примера_обнуляется_в_массиве():
    # Настоящая утечка ИНН нашлась именно в массиве разделов.
    разбор = {"debtors": [{"inn": "0000000000"}, {"inn": "7707083893"}]}
    обнулено = parsing.check_leak(разбор, {"debtors.inn": {"0000000000"}})
    assert обнулено == 1
    assert разбор["debtors"][0]["inn"] == ""
    assert разбор["debtors"][1]["inn"] == "7707083893"


def test_проверка_утечки_терпит_мусор():
    assert parsing.check_leak("не словарь", {"a.b": {"x"}}) == 0
    assert parsing.check_leak({"debtors": [None, "строка"]}, {"debtors.inn": {"x"}}) == 0


def test_инн_с_неверной_контрольной_суммой_обнуляется():
    разбор = parsing.sanitize_mortgage({"debtors": [{"inn": "1234567890"}]})
    assert разбор["debtors"][0]["inn"] == ""


def test_верный_инн_остаётся():
    разбор = parsing.sanitize_mortgage({"debtors": [{"inn": "7707083893"}]})
    assert разбор["debtors"][0]["inn"] == "7707083893"


def test_дата_не_в_формате_обнуляется():
    разбор = parsing.sanitize_mortgage(
        {"debtors": [{"birthDate": "1 января 1980"}, {"birthDate": "01.01.1980"}]})
    assert разбор["debtors"][0]["birthDate"] == ""
    assert разбор["debtors"][1]["birthDate"] == "01.01.1980"


def test_предохранитель_терпит_мусор():
    assert parsing.sanitize_mortgage("не словарь") == "не словарь"
    assert parsing.sanitize_mortgage({"debtors": ["строка"]}) == {"debtors": ["строка"]}
