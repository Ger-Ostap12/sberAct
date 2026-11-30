"""Помощник HTTP-тестов отвечает на живых ручках бэкенда."""
import os
import sys

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from asgi_client import ASGIClient  # noqa: E402


def _client() -> ASGIClient:
    import main

    return ASGIClient(main.app)


def test_здоровье_отвечает():
    ответ = _client().get("/health")
    assert ответ.status_code == 200
    assert ответ.json()["status"] == "healthy"


def test_неизвестная_ручка_даёт_404():
    assert _client().get("/нет-такой-ручки").status_code == 404


def test_запрос_без_файла_отклоняется():
    # Контракт ручки: без тела с документом это ошибка проверки, а не 500.
    ответ = _client().post("/docx-text")
    assert ответ.status_code == 422
