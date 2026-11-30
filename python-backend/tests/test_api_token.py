"""Доступ к API: без токена отказ, открытые ручки и источники — списком."""
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

import api_token  # noqa: E402
from asgi_client import ASGIClient  # noqa: E402

# Токен уезжает в HTTP-заголовок, поэтому только ASCII.
ТОКЕН = "test-token-1234567890"


@pytest.fixture
def клиент():
    import main

    return ASGIClient(main.app)


@pytest.fixture
def с_токеном(monkeypatch):
    monkeypatch.setenv(api_token.ENV, ТОКЕН)


@pytest.fixture
def без_токена(monkeypatch):
    monkeypatch.delenv(api_token.ENV, raising=False)


def test_без_переменной_проверка_выключена(клиент, без_токена):
    # Dev: бэкенд поднимают руками, токен выдавать некому.
    assert not api_token.required()
    assert клиент.get("/templates").status_code == 200


def test_с_токеном_запрос_без_заголовка_отклоняется(клиент, с_токеном):
    ответ = клиент.get("/templates")
    assert ответ.status_code == 401
    assert "токен" in ответ.json()["detail"].lower()


def test_чужой_токен_отклоняется(клиент, с_токеном):
    ответ = клиент.get("/templates", headers={api_token.HEADER: "wrong-token"})
    assert ответ.status_code == 401


def test_верный_токен_пропускается(клиент, с_токеном):
    ответ = клиент.get("/templates", headers={api_token.HEADER: ТОКЕН})
    assert ответ.status_code == 200


@pytest.mark.parametrize("путь", sorted(api_token.OPEN_PATHS))
def test_открытые_ручки_доступны_без_токена(клиент, с_токеном, путь):
    # Electron пингует их до того, как узнал токен, и при обновлении.
    assert клиент.get(путь).status_code == 200


def test_данные_не_отдаются_без_токена(клиент, с_токеном):
    # Разбор документа — главное, что нельзя отдавать чужой странице.
    ответ = клиент.post("/analyze-text", json={"text": "Иванов Иван Иванович"})
    assert ответ.status_code == 401


def test_свой_источник_получает_разрешение_cors(клиент, без_токена):
    ответ = клиент.get("/health", headers={"Origin": "null"})
    assert ответ.headers.get("access-control-allow-origin") == "null"


def test_чужой_источник_разрешения_не_получает(клиент, без_токена):
    ответ = клиент.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in ответ.headers


def test_звёздочки_в_списке_источников_нет():
    from api import app_factory

    assert "*" not in app_factory.ALLOWED_ORIGINS
