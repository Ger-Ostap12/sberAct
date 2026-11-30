"""Схемы запросов API: состав проверяется, значения не переписываются.

Проверка умышленно мягкая (`extra="allow"`, скаляры строками-или-чем-угодно):
ловим грубую форму — список вместо объекта, объект вместо списка, — но не
приводим типы. Приведение изменило бы данные, которые дальше идут в акт, а
эталон этого не прощает. Ужесточать по одной модели, когда появится замер.
"""
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict


class Сторона(BaseModel):
    """Должник, третье лицо, созаёмщик, поручитель, наследник."""

    model_config = ConfigDict(extra="allow")

    id: Optional[Any] = None
    name: Optional[Any] = None
    address: Optional[Any] = None
    inn: Optional[Any] = None
    ogrn: Optional[Any] = None
    birthDate: Optional[Any] = None
    snils: Optional[Any] = None


class Обязательство(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: Optional[Any] = None
    contractNumber: Optional[Any] = None
    contractDate: Optional[Any] = None
    obligationType: Optional[Any] = None


class ПредметЗалога(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: Optional[Any] = None
    collateralType: Optional[Any] = None
    objectName: Optional[Any] = None
    collateralValue: Optional[Any] = None
    cadastralNumber: Optional[Any] = None


class ПредметИпотеки(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: Optional[Any] = None
    description: Optional[Any] = None
    cadastralNumber: Optional[Any] = None
    address: Optional[Any] = None
    startingPrice: Optional[Any] = None


class ДанныеГенерации(BaseModel):
    """Разбор плюс выбор юриста — то, что уезжает в генератор."""

    model_config = ConfigDict(extra="allow")

    documentType: Optional[Any] = None
    entityType: Optional[Any] = None
    fields: Optional[Dict[str, Any]] = None
    debtors: Optional[List[Сторона]] = None
    thirdParties: Optional[List[Сторона]] = None
    heirs: Optional[List[Сторона]] = None
    coborrowers: Optional[List[Сторона]] = None
    guarantors: Optional[List[Сторона]] = None
    creditors: Optional[List[Сторона]] = None
    obligations: Optional[List[Обязательство]] = None
    collaterals: Optional[List[ПредметЗалога]] = None
    mortgageProperties: Optional[List[ПредметИпотеки]] = None


class GenerateRequest(BaseModel):
    """Тело `POST /generate-document`."""

    model_config = ConfigDict(extra="allow")

    template_type: Optional[str] = None
    data: Optional[Dict[str, Any]] = None


class ZipRequest(BaseModel):
    """Тело `POST /download-all-documents`: идентификаторы через запятую."""

    model_config = ConfigDict(extra="allow")

    document_ids: Optional[str] = None
    download_path: Optional[str] = None
