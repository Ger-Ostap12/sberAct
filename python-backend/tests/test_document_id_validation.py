"""Идентификатор документа уезжает в имя файла, поэтому проверяется как UUID."""
import os
import sys
import uuid

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from asgi_client import ASGIClient  # noqa: E402


@pytest.fixture
def клиент():
    import main

    return ASGIClient(main.app)


@pytest.mark.parametrize("плохой", [
    "../../../../Windows/win.ini",
    "..%2f..%2fsecret",
    "не-uuid",
    "a" * 40,
])
def test_путь_вместо_идентификатора_отклоняется(клиент, плохой):
    ответ = клиент.get("/download-document/%s" % плохой)
    assert ответ.status_code in (400, 404, 422), ответ.status_code
    assert "win.ini" not in ответ.text


def test_правильный_uuid_доходит_до_поиска(клиент):
    # Документа нет — значит проверка пропустила, а искал уже обработчик.
    ответ = клиент.get("/download-document/%s" % uuid.uuid4())
    assert ответ.status_code == 404


def test_удаление_по_чужому_пути_отклоняется(клиент):
    ответ = клиент.delete("/documents/..%2f..%2fetc")
    assert ответ.status_code in (400, 404, 422)


def test_список_идентификаторов_чистится():
    from api import deps

    assert deps.document_ids_from("") == []
    годный = str(uuid.uuid4())
    assert deps.document_ids_from(" %s , " % годный) == [годный]


def test_список_с_путём_отклоняется():
    from api import deps
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as отказ:
        deps.document_ids_from("%s,../../secret" % uuid.uuid4())
    assert отказ.value.status_code == 400


def test_архив_по_чужим_идентификаторам_не_собирается(клиент):
    ответ = клиент.post("/download-all-documents", json={"document_ids": "../../secret"})
    assert ответ.status_code == 400
