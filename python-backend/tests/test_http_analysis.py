"""HTTP-контракт разбора: файл, текст, извлечение DOCX и правки."""
import io
import os
import sys
from unittest.mock import Mock

import pytest
from docx import Document

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import deps  # noqa: E402
from asgi_client import ASGIClient  # noqa: E402

РАЗБОР = {"documentType": "rtk", "fields": {"debtorName": "Иванов Иван Иванович"}}


@pytest.fixture
def клиент(monkeypatch):
    import llm_api
    import main

    # Фоновая проверка LLM в HTTP-тестах не нужна и зависит от железа.
    monkeypatch.setattr(llm_api, "start_checks", lambda *a, **k: None)
    yield ASGIClient(main.app)
    main.app.dependency_overrides.clear()


@pytest.fixture
def анализатор():
    подделка = Mock()
    подделка.analyze.return_value = РАЗБОР
    подделка.analyze_from_text.return_value = РАЗБОР
    подделка.extract_text.return_value = "Текст заявления"
    подделка.extract_sections.return_value = [{"title": "Шапка", "text": "Текст заявления"}]
    return подделка


def подставить(анализатор):
    import main

    main.app.dependency_overrides[deps.analyzer] = lambda: анализатор


def докс(текст: str = "Заявление о признании должника банкротом") -> bytes:
    поток = io.BytesIO()
    документ = Document()
    документ.add_paragraph(текст)
    документ.save(поток)
    return поток.getvalue()


def файл(имя="Заявление.docx", содержимое=None):
    тип = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    return {"document": (имя, содержимое if содержимое is not None else докс(), тип)}


def test_разбор_файла_отдаёт_данные(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-document", files=файл(), data={"llm": "false"})
    assert ответ.status_code == 200
    assert ответ.json() == {"success": True, "data": РАЗБОР}


def test_чужое_расширение_это_400(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-document", files=файл("Заявление.txt", "текст".encode("utf-8")))
    assert ответ.status_code == 400
    assert "docx" in ответ.json()["detail"]["message"].lower()
    анализатор.analyze.assert_not_called()


def test_пустой_файл_это_400(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-document", files=файл("Заявление.docx", b""))
    assert ответ.status_code == 400


def test_запрос_без_файла_это_422(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-document", data={"llm": "false"})
    assert ответ.status_code == 422
    assert ответ.json()["detail"]["code"] == "INVALID_REQUEST"


def test_битый_докс_это_отказ_по_входу_а_не_пятисотый(клиент, анализатор):
    подставить(анализатор)
    # Так ведёт себя продовый разбор: python-docx не открывает файл и даёт ValueError.
    анализатор.analyze.side_effect = ValueError(
        "Не удалось прочитать документ: файл повреждён")

    ответ = клиент.post("/analyze-document", files=файл(), data={"llm": "false"})
    assert ответ.status_code in (400, 422)
    detail = ответ.json()["detail"]
    assert detail["code"] and detail["hint"]


def test_сбой_разбора_это_500_конвертом(клиент, анализатор):
    подставить(анализатор)
    анализатор.analyze.side_effect = RuntimeError("C:/Users/ivanov/заявление.docx")

    ответ = клиент.post("/analyze-document", files=файл(), data={"llm": "false"})
    assert ответ.status_code == 500
    assert "ivanov" not in str(ответ.json()["detail"])
    assert ответ.json()["detail"]["incidentId"] == ответ.headers["X-Request-ID"]


def test_разбор_текста_отдаёт_данные(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-text", json={"text": "Заявление", "llm": False})
    assert ответ.status_code == 200
    assert ответ.json()["data"] == РАЗБОР


def test_разбор_текста_без_поля_это_422(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/analyze-text", json={"llm": False})
    assert ответ.status_code == 422
    assert ответ.json()["detail"]["code"] == "INVALID_REQUEST"


def test_номер_фоновой_проверки_приезжает_с_разбором(клиент, анализатор, monkeypatch):
    import llm_api

    подставить(анализатор)
    monkeypatch.setattr(llm_api, "start_checks", lambda *a, **k: "job-42")
    тело = клиент.post("/analyze-text", json={"text": "Заявление"}).json()
    assert тело["llmCheckJobId"] == "job-42"


def test_текст_докса_отдаётся_с_секциями(клиент, анализатор):
    подставить(анализатор)
    тело = клиент.post("/docx-text", files=файл()).json()
    assert тело["success"] is True
    assert тело["text"] == "Текст заявления"
    assert тело["sections"][0]["title"] == "Шапка"


def test_текст_пустого_докса_это_400(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/docx-text", files=файл("Заявление.docx", b""))
    assert ответ.status_code == 400


def test_правки_возвращаются_доксом(клиент, анализатор):
    подставить(анализатор)
    исходный = докс("Старый текст")
    анализатор.extract_text.return_value = "Старый текст"

    ответ = клиент.post("/docx-apply-edits",
                        files=файл("Заявление.docx", исходный),
                        data={"edited_text": "Новый текст"})
    assert ответ.status_code == 200
    assert ответ.content[:2] == b"PK"
    документ = Document(io.BytesIO(ответ.content))
    assert "Новый текст" in "\n".join(p.text for p in документ.paragraphs)


def test_правки_без_файла_это_422(клиент, анализатор):
    подставить(анализатор)
    ответ = клиент.post("/docx-apply-edits", data={"edited_text": "Новый текст"})
    assert ответ.status_code == 422
