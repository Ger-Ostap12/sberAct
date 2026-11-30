"""Зависимости обработчиков: подмена без обезьяньих заплат на модуль."""
import os
import sys
from unittest.mock import Mock

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import deps  # noqa: E402
from asgi_client import ASGIClient  # noqa: E402


@pytest.fixture
def приложение():
    import main

    yield main.app
    main.app.dependency_overrides.clear()


def test_зависимости_отдают_одиночек():
    assert deps.analyzer() is deps.document_analyzer
    assert deps.generator() is deps.document_generator
    assert deps.templates() is deps.template_manager


def test_подмена_зависимости_доходит_до_ручки(приложение):
    подделка = Mock()
    подделка.get_all_templates.return_value = [{"id": "подменённый"}]
    приложение.dependency_overrides[deps.templates] = lambda: подделка

    ответ = ASGIClient(приложение).get("/templates")
    assert ответ.status_code == 200
    assert ответ.json() == [{"id": "подменённый"}]


def test_без_подмены_работает_настоящий(приложение):
    ответ = ASGIClient(приложение).get("/templates")
    assert ответ.status_code == 200
    assert isinstance(ответ.json(), (list, dict))


def test_подмена_одиночки_в_модуле_тоже_видна(приложение, monkeypatch):
    # Старые тесты патчат deps.document_generator — значение берётся в момент
    # вызова, поэтому этот путь остаётся рабочим.
    подделка = Mock()
    monkeypatch.setattr(deps, "document_generator", подделка)
    assert deps.generator() is подделка
