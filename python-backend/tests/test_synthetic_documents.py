"""Одно дело в разных формах разбирается одинаково: ответы заданы заранее."""

import itertools
import os
import sys
from decimal import Decimal

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))
sys.path.insert(0, _THIS)

import synthetic_corpus as SC  # noqa: E402
import value_readers as VR  # noqa: E402
from document_analyzer import DocumentAnalyzer  # noqa: E402
from uncovered_formats import UNCOVERED  # noqa: E402

_analyzer = DocumentAnalyzer()
_cache = {}


def _analyze(labels, layout, values):
    key = (labels, layout, values)
    if key not in _cache:
        text, expected = SC.build(labels, layout, SC.VALUE_SETS[values])
        _cache[key] = (_analyzer.analyze_from_text(text, 2), expected)
    return _cache[key]


def _missing(result, expected):
    fields = result.get("fields") or {}
    wrong = {k: (v, fields.get(k)) for k, v in expected.items() if fields.get(k) != v}
    for key, want in SC.EXPECTED_AMOUNTS.items():
        got = VR.read_money(fields.get(key))
        if got is None or got != Decimal(want):
            wrong[key] = (want, fields.get(key))
    return wrong


@pytest.mark.parametrize("labels,layout,values", list(itertools.product(
    SC.LABEL_SETS, SC.LAYOUTS, SC.VALUE_SETS)))
def test_same_case_in_any_form(labels, layout, values):
    result, expected = _analyze(labels, layout, values)
    wrong = _missing(result, expected)
    known = UNCOVERED.get((labels, layout, values))
    if known:
        assert set(wrong) == set(known), (
            f"Непокрытая форма ({labels}/{layout}/{values}) изменилась: "
            f"ждали {sorted(known)}, разошлись {sorted(wrong)}"
        )
        return
    assert not wrong, "\n".join(
        f"{k}: ждём {w!r}, факт {g!r}" for k, (w, g) in wrong.items())


@pytest.mark.parametrize("layout", SC.LAYOUTS)
def test_decoy_values_do_not_reach_fields(layout):
    """Приманки в теле (статья, счёт, номер приказа, депозит) полями не станут."""
    text, expected = SC.build_with_traps("корпус", layout)
    result = _analyzer.analyze_from_text(text, 2)
    wrong = _missing(result, expected)
    assert not wrong, "\n".join(
        f"{k}: ждём {w!r}, факт {g!r}" for k, (w, g) in wrong.items())


def test_uncovered_list_has_no_stale_entries():
    """Запись журнала обязана ссылаться на существующую ось."""
    for labels, layout, values in UNCOVERED:
        assert labels in SC.LABEL_SETS
        assert layout in SC.LAYOUTS
        assert values in SC.VALUE_SETS
