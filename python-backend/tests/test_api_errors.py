"""Отказы API одного вида: код, текст и подсказка, без утечки исключения."""
import os
import sys
from unittest.mock import Mock

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import (
    deps,
    errors,  # noqa: E402
)
from asgi_client import ASGIClient  # noqa: E402


@pytest.fixture
def клиент():
    import main

    return ASGIClient(main.app)


def test_каждый_тип_несёт_свой_код_и_состояние():
    пары = [
        (errors.InputError, 400, "INVALID_INPUT"),
        (errors.NotFoundError, 404, "NOT_FOUND"),
        (errors.ExtractionError, 422, "EXTRACTION_FAILED"),
        (errors.TemplateNotFoundError, 422, "TEMPLATES_UNAVAILABLE"),
        (errors.ConverterUnavailableError, 503, "CONVERTER_UNAVAILABLE"),
        (errors.ConverterTimeoutError, 504, "CONVERTER_TIMEOUT"),
    ]
    for тип, состояние, код in пары:
        отказ = тип("текст юристу")
        assert отказ.status_code == состояние
        assert отказ.detail["code"] == код
        assert отказ.detail["message"] == "текст юристу"
        assert отказ.detail["hint"], "подсказка обязательна: юрист должен знать что делать"


def test_отказ_доезжает_до_клиента_в_едином_виде(клиент):
    ответ = клиент.post("/analyze-text", json={"text": ""})
    assert ответ.status_code == 400
    тело = ответ.json()["detail"]
    assert set(("code", "message", "hint", "incidentId")) <= set(тело)
    # Код выводится из исключения, а не ставится общим на все отказы по входу.
    assert тело["code"] == "INVALID_INPUT"


def test_пустой_файл_отклоняется_с_кодом(клиент):
    ответ = клиент.post("/analyze-document", files={"document": ("з.docx", b"", "application/octet-stream")})
    assert ответ.status_code == 400
    assert ответ.json()["detail"]["code"] == "INVALID_INPUT"


def test_чужой_формат_отклоняется(клиент):
    ответ = клиент.post("/analyze-document", files={"document": ("з.txt", b"x", "text/plain")})
    assert ответ.status_code == 400
    assert "docx" in ответ.json()["detail"]["message"]


def test_текст_исключения_наружу_не_уходит(клиент, monkeypatch):
    import main

    подделка = Mock()
    подделка.generate.side_effect = RuntimeError("internal secret: C:\\Users\\ivanov\\key")
    monkeypatch.setattr(deps, "document_generator", подделка)

    ответ = клиент.post("/generate-document", json={"template_type": "x", "data": {"a": 1}})
    assert ответ.status_code == 500
    assert "internal secret" not in ответ.text
    assert "ivanov" not in ответ.text
    тело = ответ.json()["detail"]
    assert тело["code"] == "UNEXPECTED_ERROR"
    assert тело["incidentId"] == ответ.headers["X-Request-ID"]


def test_нет_обязательных_полей_для_генерации(клиент):
    ответ = клиент.post("/generate-document", json={"template_type": "", "data": {}})
    assert ответ.status_code == 400
    assert ответ.json()["detail"]["code"] == "INVALID_INPUT"


@pytest.mark.parametrize("путь", ["/download-zip", "/download-zip-save"])
def test_фолбэки_закрытого_режима_удалены(клиент, путь):
    # Браузерный режим закрыт: эти ручки звал только он.
    assert клиент.get(путь).status_code == 404


def test_удаление_документа_ручки_больше_нет(клиент):
    import uuid

    assert клиент.delete("/documents/%s" % uuid.uuid4()).status_code == 404
