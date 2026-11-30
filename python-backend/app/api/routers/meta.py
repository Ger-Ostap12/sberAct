"""Служебные ручки и справочники: состояние, шаблоны, опека, банки."""
from creditor_registry import list_banks
from fastapi import APIRouter
from fastapi.responses import Response

from api import deps, errors

router = APIRouter(tags=["Справки"], responses=errors.RESPONSES)


@router.get("/", summary="Имя и состояние службы")
async def root():
    return {"message": "SberAct Document Generator API", "status": "running"}


@router.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return Response(status_code=204)


@router.get("/health", summary="Готовность компонентов")
async def health_check():
    return {"status": "healthy", "components": {
        "analyzer": "ready",
        "generator": "ready",
        "templates": "ready",
    }}


@router.get("/templates", summary="Доступные шаблоны актов")
async def get_templates(шаблоны: deps.Шаблоны):
    return шаблоны.get_all_templates()


@router.get("/guardianship", summary="Органы опеки Ростова-на-Дону по районам")
async def get_guardianship():
    """Единый источник для выпадающего списка и автозаполнения на форме."""
    from guardianship_registry import available_districts, office_by_district

    return [
        {"district": district, **(office_by_district(district) or {})}
        for district in available_districts()
    ]


@router.get("/banks", summary="Реестр банков-кредиторов")
async def get_banks():
    """Единый источник выпадающего списка и автозаполнения реквизитов."""
    return list_banks()
