"""HTTP-контракт ручек конвертера: проброс и отказы сайдкара как в проде."""
import os
import sys

import httpx
import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from asgi_client import ASGIClient  # noqa: E402
from services import converter_service  # noqa: E402


@pytest.fixture
def клиент():
    import main

    yield ASGIClient(main.app)
    main.app.dependency_overrides.clear()


class ОтвечающийКонвертер:
    """Подделка соединения: отвечает так же, как живой сайдкар через httpx."""

    def __init__(self, ответ=None, сбой=None):
        self._ответ = ответ
        self._сбой = сбой

    def build_request(self, method, url, **kwargs):
        return httpx.Request(method, url)

    async def send(self, request, stream=False):
        if self._сбой is not None:
            raise self._сбой
        return self._ответ


def ответ_конвертера(тело=b'{"ok": true}', код=200):
    return httpx.Response(код, content=тело, headers={"content-type": "application/json"},
                          request=httpx.Request("POST", "http://конвертер/convert/analyze"))


def подставить_соединение(monkeypatch, соединение):
    monkeypatch.setattr(converter_service, "client", lambda: соединение)


def test_состояние_без_процесса(клиент, monkeypatch):
    monkeypatch.setattr(converter_service, "process", None)

    async def нет_связи():
        return False

    monkeypatch.setattr(converter_service, "healthy", нет_связи)
    assert клиент.get("/converter/status").json() == {"running": False, "healthy": False}


def test_остановка_всегда_отвечает_успехом(клиент, monkeypatch):
    убит = []
    monkeypatch.setattr(converter_service, "kill", lambda: убит.append(True))
    assert клиент.post("/converter/stop").json() == {"ok": True}
    assert убит == [True]


def test_запуск_без_установленного_конвертера_не_пятисотит(клиент, monkeypatch):
    """Отсутствие конвертера — штатная ситуация: фронт показывает «не установлен»."""
    async def нет_связи():
        return False

    monkeypatch.setattr(converter_service, "healthy", нет_связи)
    monkeypatch.setattr(converter_service, "command", lambda: None)

    ответ = клиент.post("/converter/start")
    assert ответ.status_code == 200
    assert ответ.json()["ok"] is False


def test_запуск_переиспользует_живой_конвертер(клиент, monkeypatch):
    async def уже_жив():
        return True

    monkeypatch.setattr(converter_service, "healthy", уже_жив)
    monkeypatch.setattr(converter_service, "process", None)
    тело = клиент.post("/converter/start").json()
    assert тело == {"ok": True, "external": True}


def test_проброс_отдаёт_ответ_конвертера(клиент, monkeypatch):
    подставить_соединение(monkeypatch, ОтвечающийКонвертер(ответ=ответ_конвертера()))
    ответ = клиент.post("/convert/analyze", content=b"{}")
    assert ответ.status_code == 200
    assert ответ.json() == {"ok": True}


def test_конвертер_не_запущен_это_503(клиент, monkeypatch):
    сбой = httpx.ConnectError("соединение отклонено")
    подставить_соединение(monkeypatch, ОтвечающийКонвертер(сбой=сбой))

    ответ = клиент.post("/convert/analyze", content=b"{}")
    assert ответ.status_code == 503
    detail = ответ.json()["detail"]
    assert detail["code"] == "CONVERTER_UNAVAILABLE"
    assert detail["hint"]


def test_конвертер_молчит_это_504(клиент, monkeypatch):
    сбой = httpx.ReadTimeout("ответа нет")
    подставить_соединение(monkeypatch, ОтвечающийКонвертер(сбой=сбой))

    ответ = клиент.post("/convert/analyze", content=b"{}")
    assert ответ.status_code == 504
    assert ответ.json()["detail"]["code"] == "CONVERTER_TIMEOUT"


def test_обрыв_связи_не_выносит_текст_исключения(клиент, monkeypatch):
    сбой = httpx.RemoteProtocolError("сервер оборвал соединение на 0x5f")
    подставить_соединение(monkeypatch, ОтвечающийКонвертер(сбой=сбой))

    ответ = клиент.post("/convert/analyze", content=b"{}")
    assert ответ.status_code == 503
    assert "0x5f" not in str(ответ.json()["detail"])


def test_ошибка_конвертера_доезжает_своим_кодом(клиент, monkeypatch):
    """422 от самого конвертера — это его ответ, а не наш отказ."""
    подставить_соединение(
        monkeypatch,
        ОтвечающийКонвертер(ответ=ответ_конвертера('{"detail": "скан не читается"}'.encode("utf-8"), 422)))

    ответ = клиент.post("/convert/analyze", content=b"{}")
    assert ответ.status_code == 422


def test_проброс_обновляет_отсчёт_простоя(клиент, monkeypatch):
    подставить_соединение(monkeypatch, ОтвечающийКонвертер(ответ=ответ_конвертера()))
    monkeypatch.setattr(converter_service, "last_used", None)
    клиент.get("/convert/status")
    assert converter_service.last_used is not None
