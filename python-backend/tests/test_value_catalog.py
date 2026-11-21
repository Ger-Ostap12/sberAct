"""Каждое написание из каталога читается, ничего лишнего — нет."""

import os
import sys
from decimal import Decimal

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))
sys.path.insert(0, _THIS)

import value_catalog as CAT  # noqa: E402
import value_readers as VR  # noqa: E402

READERS = {
    "MONEY": VR.read_money,
    "DATE": VR.read_date,
    "INN": VR.read_inn,
    "OGRN": VR.read_ogrn,
    "SNILS": VR.read_snils,
    "KPP": VR.read_kpp,
    "CASE_NUMBER": VR.read_case_number,
    "CONTRACT_NUMBER": VR.read_contract_number,
}


def _positive_cases():
    for name in READERS:
        for src, expected in getattr(CAT, name):
            yield pytest.param(name, src, expected, id=f"{name}-{src}")


def _negative_cases():
    for name in READERS:
        for src in getattr(CAT, name + "_NOT"):
            yield pytest.param(name, src, id=f"{name}-{src or 'пусто'}")


@pytest.mark.parametrize("kind,src,expected", list(_positive_cases()))
def test_catalog_value_is_read(kind, src, expected):
    got = READERS[kind](src)
    assert got is not None, f"{kind}: написание «{src}» не прочитано"
    if kind == "MONEY":
        assert got == Decimal(expected)
    else:
        assert got == expected


@pytest.mark.parametrize("kind,src", list(_negative_cases()))
def test_catalog_non_value_is_rejected(kind, src):
    assert READERS[kind](src) is None, f"{kind}: «{src}» принято за значение"


def test_every_type_has_both_lists():
    """Тип без отрицательного списка проверен наполовину."""
    for name in READERS:
        assert getattr(CAT, name), f"{name}: пустой каталог"
        assert getattr(CAT, name + "_NOT"), f"{name}: нет отрицательного списка"
