"""Строка журнала на запрос: key=value, incident_id, уровень по исходу."""
import logging
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from asgi_client import ASGIClient  # noqa: E402


@pytest.fixture
def приложение():
    import main

    return main.app


def строки(caplog):
    return [r for r in caplog.records if r.name == "sberact.request"]


def test_успех_пишется_одной_строкой(приложение, caplog):
    with caplog.at_level(logging.INFO, logger="sberact.request"):
        ответ = ASGIClient(приложение).get("/health")
    assert ответ.status_code == 200
    записи = строки(caplog)
    assert len(записи) == 1
    текст = записи[0].getMessage()
    for часть in ("method=GET", "path=/health", "status=200", "duration_ms="):
        assert часть in текст, текст


def test_идентификатор_совпадает_с_заголовком(приложение, caplog):
    with caplog.at_level(logging.INFO, logger="sberact.request"):
        ответ = ASGIClient(приложение).get("/health")
    инцидент = ответ.headers["X-Request-ID"]
    assert "request_id=" + инцидент in строки(caplog)[0].getMessage()


def test_отказ_по_входу_остаётся_info(приложение, caplog):
    with caplog.at_level(logging.INFO, logger="sberact.request"):
        ASGIClient(приложение).get("/download-document/не-uuid")
    запись = строки(caplog)[-1]
    assert запись.levelno == logging.INFO
    assert "status=422" in запись.getMessage()


def test_тело_запроса_в_журнал_не_попадает(приложение, caplog):
    with caplog.at_level(logging.INFO, logger="sberact.request"):
        ASGIClient(приложение).post("/analyze-text", json={"text": "Иванов Иван Иванович"})
    for запись in строки(caplog):
        assert "Иванов" not in запись.getMessage()
