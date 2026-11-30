# -*- coding: utf-8 -*-
"""Общая настройка pytest: добавляет app/ в sys.path для импорта модулей backend."""
import os
import sys

APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

import json
from pathlib import Path

import pytest


def pytest_addoption(parser):
    parser.addoption(
        "--require-golden-corpus", action="store_true",
        help="Завершить проверку с ошибкой, если отсутствуют документы golden-корпуса.",
    )


def _slow_files():
    """Имена медленных файлов тестов; список ведётся по `pytest --durations`."""
    путь = Path(__file__).resolve().parent / "slow_tests.txt"
    if not путь.is_file():
        return set()
    строки = путь.read_text(encoding="utf-8").splitlines()
    return {s.strip() for s in строки if s.strip() and not s.startswith("#")}


def pytest_collection_modifyitems(config, items):
    """Маркеры расставляются по расположению и списку, а не руками в 225 файлах."""
    медленные = _slow_files()
    for item in items:
        путь = Path(str(item.fspath))
        части = set(путь.parts)
        if "golden" in части or "golden_gen" in части:
            item.add_marker(pytest.mark.golden)
        elif путь.name in медленные:
            item.add_marker(pytest.mark.slow)
        else:
            item.add_marker(pytest.mark.fast)


def pytest_sessionstart(session):
    if not session.config.getoption("--require-golden-corpus"):
        return
    tests = Path(__file__).resolve().parent
    with (tests / "golden" / "golden_master.json").open(encoding="utf-8") as source:
        expected = json.load(source)
    corpus = tests.parents[1] / "заявления"
    missing = [name for name in expected if not (corpus / name).is_file()]
    if not expected or missing:
        raise pytest.UsageError(
            f"Golden-корпус неполон: отсутствует {len(missing)} из {len(expected)} документов. "
            "Подготовьте тестовый корпус перед обязательной проверкой CI."
        )
