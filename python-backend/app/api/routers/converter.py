"""Ручки конвертера: проброс /convert/* и управление сайдкаром."""
from fastapi import APIRouter, Request
from services import converter_service

from api import errors

router = APIRouter(tags=["Конвертер"], responses=errors.RESPONSES)


async def _proxy(conv_path: str, request: Request):
    # Catch-all не привязан к конкретным путям: контракт (analyze, scan, native,
    # status, download) живёт на стороне фронта.
    return await converter_service.proxy(f"{converter_service.API_URL}/{conv_path}", request)


@router.get("/convert/{conv_path:path}", summary="Проброс чтения к конвертеру")
async def convert_proxy_get(conv_path: str, request: Request):
    return await _proxy(conv_path, request)


@router.post("/convert/{conv_path:path}", summary="Проброс конвертации")
async def convert_proxy_post(conv_path: str, request: Request):
    return await _proxy(conv_path, request)


@router.post("/converter/start", summary="Поднять конвертер и дождаться готовности")
async def converter_start():
    return await converter_service.start()


@router.post("/converter/stop", summary="Остановить наш процесс конвертера")
async def converter_stop():
    converter_service.kill()
    return {"ok": True}


@router.get("/converter/status", summary="Запущен ли конвертер и отвечает ли")
async def converter_status():
    return await converter_service.status()
