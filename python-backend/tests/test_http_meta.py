"""HTTP-контракт справочных ручек: состав ответа и коды отказов."""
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
def клиент():
    import main

    yield ASGIClient(main.app)
    main.app.dependency_overrides.clear()


def test_корень_называет_службу(клиент):
    ответ = клиент.get("/")
    assert ответ.status_code == 200
    assert ответ.json()["status"] == "running"


def test_здоровье_перечисляет_компоненты(клиент):
    тело = клиент.get("/health").json()
    assert тело["status"] == "healthy"
    assert set(тело["components"]) == {"analyzer", "generator", "templates"}


def test_favicon_не_шумит_четырьмястами(клиент):
    # Браузерный запрос значка не должен попадать в журнал как отказ.
    assert клиент.get("/favicon.ico").status_code == 204


def test_шаблоны_отдаются_списком(клиент):
    ответ = клиент.get("/templates")
    assert ответ.status_code == 200
    assert isinstance(ответ.json(), (list, dict))


def test_опека_отдаёт_районы_с_реквизитами(клиент):
    тело = клиент.get("/guardianship").json()
    assert тело and all("district" in запись for запись in тело)


def test_банки_отдаются_реестром(клиент):
    тело = клиент.get("/banks").json()
    assert isinstance(тело, list) and тело


def test_пути_сохранения_три_штуки(клиент):
    тело = клиент.get("/download-paths").json()
    assert тело["success"] is True
    assert [п["name"] for п in тело["paths"]] == ["Рабочий стол", "Папка приложения", "Документы"]


def test_диагностика_отдаёт_события_и_версию(клиент):
    тело = клиент.get("/diagnostics").json()
    assert "events" in тело and тело["pythonVersion"]


def test_несуществующая_ручка_отвечает_конвертом_отказа(клиент):
    ответ = клиент.get("/такой-ручки-нет")
    assert ответ.status_code == 404
    detail = ответ.json()["detail"]
    assert detail["code"] and detail["message"] and detail["incidentId"]


def test_сбой_источника_данных_не_утекает_наружу(клиент):
    """500 обязан прийти конвертом, без текста исключения и без трейсбека."""
    import main

    подделка = Mock()
    подделка.get_all_templates.side_effect = RuntimeError("пароль в тексте сбоя")
    main.app.dependency_overrides[deps.templates] = lambda: подделка

    ответ = клиент.get("/templates")
    assert ответ.status_code == 500
    detail = ответ.json()["detail"]
    assert "пароль" not in str(detail)
    assert detail["incidentId"] == ответ.headers["X-Request-ID"]
