"""Описание API: каждая ручка в разделе, отказы перечислены единообразно."""
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)


@pytest.fixture(scope="module")
def схема():
    import main

    return main.app.openapi()


def test_у_каждой_ручки_есть_раздел(схема):
    без_раздела = [
        "%s %s" % (метод.upper(), путь)
        for путь, методы in схема["paths"].items()
        for метод, описание in методы.items()
        if not описание.get("tags")
    ]
    assert без_раздела == []


def test_отказы_описаны_там_где_они_возможны(схема):
    # Юрист видит один и тот же конверт отказа на всех ручках — это должно быть
    # видно и в описании, иначе клиент пишется под каждую ручку отдельно.
    for путь in ("/analyze-document", "/generate-document", "/download-all-documents"):
        for метод, описание in схема["paths"][путь].items():
            коды = set(описание["responses"])
            assert {"400", "401", "422", "500"} <= коды, (путь, метод, коды)


def test_конверт_отказа_один_и_тот_же(схема):
    пример = схема["paths"]["/generate-document"]["post"]["responses"]["400"]
    тело = пример["content"]["application/json"]["example"]["detail"]
    assert set(тело) == {"code", "message", "hint", "incidentId"}


def test_разделы_по_русски(схема):
    разделы = {
        тег
        for методы in схема["paths"].values()
        for описание in методы.values()
        for тег in описание.get("tags", [])
    }
    assert {"Анализ", "Документы", "Конвертер", "Журнал правок", "Справки"} <= разделы
