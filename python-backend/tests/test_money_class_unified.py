"""Единый денежный класс: любой старый класс суммы заменяется на MONEY_NUM.

Старые классы теряли сумму двумя способами: без точки обрывали копейки банков,
пишущих «53476.48», а со \\s переходили на следующую строку и склеивали два
числа таблицы в одно. Проверяем оба и защищаем детектор с квантификатором,
подмена в котором сделала бы сумму необязательной.
"""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from document_analyzer import DocumentAnalyzer  # noqa: E402
from patterns import MONEY_NUM, with_money_class  # noqa: E402


@pytest.mark.parametrize("dialect", [
    r"[0-9\s,]+",
    r"[0-9\s.,]+",
    r"[0-9\s,]+(?:[.,][0-9]+)?",
    r"[0-9\s.,]+(?:[.,][0-9]+)?",
    r"[0-9][0-9\s,]*(?:[.,][0-9]+)?",
    r"[0-9\s  ,]+(?:[.,][0-9]+)?",
    r"[0-9][0-9\s.,]*[0-9]",
])
def test_every_dialect_becomes_money_num(dialect):
    assert with_money_class("A(" + dialect + ")B") == "A(" + MONEY_NUM + ")B"


def test_quantified_detector_untouched():
    """«[0-9][0-9\\s.,]*[0-9]?» — детектор, а не класс: подмена сделала бы
    всю сумму необязательной через MONEY_NUM?."""
    detector = r"стоимост\w+\s+[0-9][0-9\s.,]*[0-9]?\s*руб"
    assert with_money_class(detector) == detector


def test_pattern_without_money_unchanged():
    assert with_money_class(r"ИНН[:\s]*([0-9\s]{9,12})") == r"ИНН[:\s]*([0-9\s]{9,12})"


@pytest.fixture(scope="module")
def analyzer():
    return DocumentAnalyzer()


def test_kopecks_through_dot_survive(analyzer):
    """Класс [0-9\\s,]+ обрывал «7523.45» на точке: госпошлина теряла копейки."""
    fields = analyzer.extract_ip_enforcement_fields(
        "Истец: ПАО Банк. Ответчик: ИП Иванов Иван Иванович.\n"
        "Задолженность ответчика составляет 150000.75 руб.\n"
        "Госпошлина: 7523.45 руб."
    )
    assert fields.get("stateDuty16") == "7523.45"
    assert fields.get("totalDebt") == "150000.75"


def test_capture_does_not_cross_line(analyzer):
    """Класс [0-9\\s.,]+ тянулся через перевод строки и склеивал два числа."""
    fields = analyzer.extract_ip_enforcement_fields(
        "Истец: ПАО Банк. Ответчик: ИП Иванов Иван Иванович.\n"
        "Цена иска: 100 000\n"
        "250 руб."
    )
    assert fields.get("totalDebt") == "100 000"
