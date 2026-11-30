"""Схемы запросов: настоящие данные проходят, грубая форма отклоняется."""
import io
import json
import os
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from api import schemas  # noqa: E402

ЭТАЛОН = Path(__file__).resolve().parent / "golden" / "golden_master.json"


def разбор_корпуса():
    if not ЭТАЛОН.is_file():
        pytest.skip("нет снимка golden")
    with io.open(ЭТАЛОН, encoding="utf-8") as источник:
        return json.load(источник)


def test_разбор_всего_корпуса_проходит_схему():
    # Схема не должна отвергать то, что приложение разбирает каждый день.
    for имя, разбор in разбор_корпуса().items():
        schemas.ДанныеГенерации.model_validate(разбор)


def test_плоская_форма_фронта_проходит():
    # Фронт разворачивает fields в верхний уровень — схема обязана это принять.
    разбор = next(iter(разбор_корпуса().values()))
    плоско = {**(разбор.get("fields") or {}), "obligations": разбор.get("obligations") or [],
              "debtors": разбор.get("debtors") or []}
    schemas.ДанныеГенерации.model_validate(плоско)


def test_значения_не_переписываются():
    # Приведение типов изменило бы то, что печатается в акт.
    данные = {"debtors": [{"id": "d1", "name": "Иванов И. И.", "inn": "616504761875"}]}
    модель = schemas.ДанныеГенерации.model_validate(данные)
    assert модель.debtors[0].inn == "616504761875"
    assert модель.debtors[0].name == "Иванов И. И."


def test_неизвестные_поля_сохраняются():
    модель = schemas.ДанныеГенерации.model_validate({"какое-то_новое_поле": "значение"})
    assert модель.model_extra["какое-то_новое_поле"] == "значение"


@pytest.mark.parametrize("мусор", [
    {"debtors": "Иванов"},
    {"obligations": {"contractNumber": "1"}},
    {"fields": "строка вместо словаря"},
    {"mortgageProperties": [["список вместо объекта"]]},
])
def test_грубая_форма_отклоняется(мусор):
    with pytest.raises(ValidationError):
        schemas.ДанныеГенерации.model_validate(мусор)


def test_запрос_генерации_без_полей_допустим_схемой():
    # Пустые поля отклоняет обработчик с понятным текстом, а не схема с 422.
    модель = schemas.GenerateRequest.model_validate({})
    assert модель.template_type is None and модель.data is None


def test_запрос_архива_принимает_идентификаторы_строкой():
    модель = schemas.ZipRequest.model_validate({"document_ids": "a,b", "download_path": ""})
    assert модель.document_ids == "a,b"
