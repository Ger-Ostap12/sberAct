"""HTTP-контракт генерации и выдачи актов: успех и каждый код отказа."""
import os
import sys
import uuid
import zipfile
from unittest.mock import Mock

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import deps  # noqa: E402
from asgi_client import ASGIClient  # noqa: E402

ДАННЫЕ = {"debtorName": "Иванов Иван Иванович", "caseNumber": "А53-1/2026"}


@pytest.fixture
def клиент():
    import main

    yield ASGIClient(main.app)
    main.app.dependency_overrides.clear()


@pytest.fixture
def генератор(tmp_path):
    """Подделка генератора с настоящей папкой готовых актов."""
    подделка = Mock()
    подделка.generated_dir = tmp_path
    подделка.document_meta.return_value = {}
    return подделка


def подставить(генератор):
    import main

    main.app.dependency_overrides[deps.generator] = lambda: генератор


def акт(генератор, имя="Определение о принятии") -> str:
    """Готовый .docx на диске плюс подпись рядом, как делает настоящий генератор."""
    document_id = str(uuid.uuid4())
    (генератор.generated_dir / f"{document_id}.docx").write_bytes(b"PK\x03\x04docx")
    генератор.document_meta.return_value = {"document_name": имя}
    return document_id


def test_генерация_одного_акта(клиент, генератор):
    подставить(генератор)
    генератор.generate.return_value = {
        "success": True, "document_id": "abc", "file_path": "abc.docx"}

    ответ = клиент.post("/generate-document",
                        json={"template_type": "rtk_single_obligation", "data": ДАННЫЕ})
    assert ответ.status_code == 200
    assert ответ.json() == {"success": True, "document_id": "abc", "file_path": "abc.docx"}


def test_генерация_пакета_отдаёт_предупреждения(клиент, генератор):
    подставить(генератор)
    генератор.generate.return_value = {
        "success": True, "documents": [{"name": "Акт"}], "document_ids": ["id1"],
        "count": 1, "warnings": ["Не найден шаблон: Б/Д нет ГП залог"]}

    тело = клиент.post("/generate-document",
                       json={"template_type": "tree", "data": ДАННЫЕ}).json()
    assert тело["count"] == 1
    assert тело["warnings"] == ["Не найден шаблон: Б/Д нет ГП залог"]


def test_пустые_данные_это_четырёхсотый(клиент, генератор):
    подставить(генератор)
    ответ = клиент.post("/generate-document", json={"template_type": "", "data": {}})
    assert ответ.status_code == 400
    assert ответ.json()["detail"]["code"]
    генератор.generate.assert_not_called()


def test_неверная_форма_данных_это_422(клиент, генератор):
    подставить(генератор)
    # Схема проверяет СОСТАВ: должники — список объектов, а не строк.
    ответ = клиент.post("/generate-document",
                        json={"template_type": "t", "data": {"debtors": ["Иванов"]}})
    assert ответ.status_code == 422
    assert ответ.json()["detail"]["code"] == "INVALID_REQUEST"


def test_проверка_формы_от_генератора_это_422(клиент, генератор):
    подставить(генератор)
    генератор.generate.return_value = {"success": False, "error": "Выберите хотя бы один акт"}

    ответ = клиент.post("/generate-document",
                        json={"template_type": "t", "data": ДАННЫЕ})
    assert ответ.status_code == 422
    assert ответ.json()["detail"]["code"] == "INVALID_FORM"
    assert "Выберите" in ответ.json()["detail"]["message"]


def test_нет_шаблонов_это_422_с_названиями(клиент, генератор):
    подставить(генератор)
    генератор._TREE_ACT_LABELS = {"act1": ("act1", "Определение о принятии")}
    генератор.generate.return_value = {
        "success": False, "error_code": "templates_unavailable", "unresolved_act_ids": ["act1"]}

    ответ = клиент.post("/generate-document", json={"template_type": "t", "data": ДАННЫЕ})
    assert ответ.status_code == 422
    assert "Определение о принятии" in ответ.json()["detail"]["message"]


def test_сбой_генератора_это_500_конвертом(клиент, генератор):
    подставить(генератор)
    генератор.generate.return_value = {"success": False, "error": "division by zero"}

    ответ = клиент.post("/generate-document", json={"template_type": "t", "data": ДАННЫЕ})
    assert ответ.status_code == 500
    detail = ответ.json()["detail"]
    assert detail["incidentId"] == ответ.headers["X-Request-ID"]
    assert "division by zero" not in detail["message"]


def test_падение_генератора_это_500_без_трейсбека(клиент, генератор):
    подставить(генератор)
    генератор.generate.side_effect = RuntimeError("путь C:/Users/ivanov/секрет.docx")

    ответ = клиент.post("/generate-document", json={"template_type": "t", "data": ДАННЫЕ})
    assert ответ.status_code == 500
    assert "ivanov" not in str(ответ.json()["detail"])


def test_скачивание_акта_отдаёт_файл_с_именем(клиент, генератор):
    подставить(генератор)
    document_id = акт(генератор, "Определение о принятии")

    ответ = клиент.get("/download-document/" + document_id)
    assert ответ.status_code == 200
    assert ответ.content == b"PK\x03\x04docx"
    assert "filename" in ответ.headers["content-disposition"]


def test_скачивание_несуществующего_акта_это_404(клиент, генератор):
    подставить(генератор)
    ответ = клиент.get("/download-document/" + str(uuid.uuid4()))
    assert ответ.status_code == 404
    assert ответ.json()["detail"]["code"]


def test_скачивание_по_чужому_идентификатору_это_422(клиент, генератор):
    подставить(генератор)
    # Идентификатор уезжает в имя файла: выход из папки закрыт проверкой UUID.
    ответ = клиент.get("/download-document/..%2F..%2Fsecret")
    assert ответ.status_code in (404, 422)


def test_архив_собирается_из_нескольких_актов(клиент, генератор):
    подставить(генератор)
    ids = [акт(генератор, "Акт %d" % i) for i in range(2)]

    ответ = клиент.post("/download-all-documents", json={"document_ids": ",".join(ids)})
    assert ответ.status_code == 200
    assert ответ.headers["content-type"] == "application/zip"
    assert len(ответ.content) > 0


def test_архив_без_идентификаторов_это_400(клиент, генератор):
    подставить(генератор)
    ответ = клиент.post("/download-all-documents", json={"document_ids": ""})
    assert ответ.status_code == 400


def test_архив_с_неверным_идентификатором_это_400(клиент, генератор):
    подставить(генератор)
    ответ = клиент.post("/download-all-documents", json={"document_ids": "../secret"})
    assert ответ.status_code == 400
    assert "идентификатор" in ответ.json()["detail"]["message"].lower()


def test_архив_читается_как_zip(клиент, генератор, tmp_path):
    import io

    подставить(генератор)
    document_id = акт(генератор, "Определение")
    ответ = клиент.post("/download-all-documents", json={"document_ids": document_id})
    with zipfile.ZipFile(io.BytesIO(ответ.content)) as архив:
        assert архив.namelist()
