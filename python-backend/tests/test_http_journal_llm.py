"""HTTP-контракт журнала правок и ручек LLM-слоя."""
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from asgi_client import ASGIClient  # noqa: E402


@pytest.fixture
def клиент():
    import main

    yield ASGIClient(main.app)
    main.app.dependency_overrides.clear()


@pytest.fixture
def журнал(tmp_path, monkeypatch):
    """Журнал правок уводится в tmp: в нём ПДн, настоящий файл трогать нельзя."""
    import edit_journal

    файл = tmp_path / "edits.txt"
    monkeypatch.setattr(edit_journal, "path", lambda: файл)
    return файл


def test_строки_журнала_дописываются(клиент, журнал):
    строки = [{"document": "Заявление.docx", "field": "debtorName",
               "parsed": "Иванов", "final": "Иванов Иван", "event": "правка"}]
    тело = клиент.post("/journal", json={"rows": строки}).json()
    assert тело["written"] == 1
    assert "debtorName" in журнал.read_text(encoding="utf-8")


def test_пустой_список_строк_допустим(клиент, журнал):
    assert клиент.post("/journal", json={"rows": []}).json()["written"] == 0


def test_строки_не_список_это_422(клиент, журнал):
    ответ = клиент.post("/journal", json={"rows": "одна строка"})
    assert ответ.status_code == 422
    assert ответ.json()["detail"]["code"] == "INVALID_REQUEST"


def test_журнал_выгружается_текстом(клиент, журнал):
    клиент.post("/journal", json={"rows": [{"document": "Заявление.docx"}]})
    ответ = клиент.get("/journal")
    assert ответ.status_code == 200
    assert ответ.headers["content-type"].startswith("text/plain")
    assert "Заявление.docx" in ответ.text


def test_прогрев_без_модели_это_503(клиент, monkeypatch):
    """Отсутствие модели — штатная ситуация: слой опционален, 500 быть не должно."""
    from llm import server as llm_server

    monkeypatch.setattr(llm_server, "available", lambda: False)
    ответ = клиент.post("/llm/warmup")
    assert ответ.status_code == 503
    assert ответ.json()["detail"]["code"]


def test_состояние_прогрева_отдаётся_всегда(клиент):
    тело = клиент.get("/llm/warmup").json()
    assert "state" in тело and "server" in тело and "checksDisabled" in тело


def test_подсказки_на_пустом_тексте_это_400(клиент, monkeypatch):
    from llm import server as llm_server

    monkeypatch.setattr(llm_server, "available", lambda: True)
    ответ = клиент.post("/llm/hints", json={"rawText": "   "})
    assert ответ.status_code == 400


def test_подсказки_без_модели_это_503(клиент, monkeypatch):
    from llm import server as llm_server

    monkeypatch.setattr(llm_server, "available", lambda: False)
    ответ = клиент.post("/llm/hints", json={"rawText": "Заявление о банкротстве"})
    assert ответ.status_code == 503


def test_неизвестная_задача_подсказок_это_404(клиент):
    assert клиент.get("/llm/hints/нет-такой").status_code == 404


def test_отмена_неизвестной_задачи_это_404(клиент):
    assert клиент.delete("/llm/hints/нет-такой").status_code == 404
    assert клиент.delete("/llm/checks/нет-такой").status_code == 404


def test_проверки_на_пустом_тексте_это_400(клиент):
    assert клиент.post("/llm/checks", json={"rawText": ""}).status_code == 400


def test_проверки_без_слоя_это_503(клиент, monkeypatch):
    import llm_api

    monkeypatch.setattr(llm_api, "start_checks", lambda *a, **k: None)
    ответ = клиент.post("/llm/checks", json={"rawText": "Заявление", "fields": {}})
    assert ответ.status_code == 503


def test_неизвестная_задача_проверок_это_404(клиент):
    ответ = клиент.get("/llm/checks/нет-такой")
    assert ответ.status_code == 404
    assert ответ.json()["detail"]["code"]
