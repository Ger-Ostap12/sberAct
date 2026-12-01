"""Генерация актов и выдача готовых файлов."""
import logging
import uuid
from pathlib import Path

import diagnostics
from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import ValidationError
from services import archive

from api import deps, errors, schemas

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Документы"], responses=errors.RESPONSES)

DOCX_MEDIA = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# Слова, по которым понятная проверка формы отличается от сбоя генерации.
ПРОВЕРКА_ФОРМЫ = ("выберите", "укажите", "обязател", "не заполнен", "требуется", "не выбран")


@router.post("/generate-document", summary="Сформировать акты по данным разбора")
async def generate_document(request_data: schemas.GenerateRequest, генератор: deps.Генератор):
    # Раньше здесь печатался ВЕСЬ request_data: это десятки килобайт
    # персональных данных в консоли на каждую генерацию.
    template_type = request_data.template_type
    extracted_data = request_data.data
    logger.info("Запрос на генерацию документа: тип %s, полей %d",
                template_type, len(extracted_data or {}))

    if not template_type or not extracted_data:
        raise errors.InputError("Отсутствуют обязательные поля: template_type или data")

    # Состав проверяет схема, а в генератор уходит ИСХОДНЫЙ словарь: приведение
    # типов изменило бы значения, которые потом печатаются в акт.
    try:
        schemas.ДанныеГенерации.model_validate(extracted_data)
    except ValidationError as exc:
        # Без перехвата отказ схемы уходил бы наружу пятисотым.
        raise errors.ApiError(
            "Не заполнены обязательные поля или указан неверный формат данных.",
            status=422, code="INVALID_REQUEST") from exc

    # Тредпул и лок: генерация пишет в общий реестр и открывает шаблоны с диска.
    def _run():
        with deps.GENERATION_LOCK:
            return генератор.generate(template_type, extracted_data)

    result = await run_in_threadpool(_run)

    if result["success"]:
        if "documents" in result:
            ответ = {
                "success": True,
                "documents": result["documents"],
                "document_ids": result["document_ids"],
                "count": result["count"],
                "message": f"Успешно сгенерировано {result['count']} документов",
            }
            # Выбранные акты, которые сформировать не удалось: нет шаблона или ветки.
            if result.get("warnings"):
                ответ["warnings"] = result["warnings"]
            return ответ
        return {
            "success": True,
            "document_id": result["document_id"],
            "file_path": result["file_path"],
        }

    if result.get("error_code") == "templates_unavailable":
        названия = ", ".join(
            getattr(генератор, "_TREE_ACT_LABELS", {}).get(act, (act, act))[1]
            for act in result.get("unresolved_act_ids", [])
        )
        обстоятельства = diagnostics.template_context(extracted_data)
        raise errors.TemplateNotFoundError(
            "Не найдены шаблоны выбранных актов: " + названия
            + ((" (" + обстоятельства + ")") if обстоятельства else ""),
            hint="Измените выбор актов или добавьте недостающие шаблоны.",
        )

    # Понятные проверки формы генератор возвращает без исключения.
    error = result.get("error") or "Не удалось сформировать документы."
    if any(слово in error.lower() for слово in ПРОВЕРКА_ФОРМЫ):
        raise errors.ApiError(error, status=422, code="INVALID_FORM")
    raise HTTPException(status_code=500, detail=diagnostics.failure(
        RuntimeError(error), message="Не удалось сформировать документы."))


@router.get("/download-document/{document_id}", summary="Скачать один готовый акт")
async def download_document(document_id: uuid.UUID, генератор: deps.Генератор):
    # Реестр и имена файлов — на строках, тип в подписи нужен для ПРОВЕРКИ.
    document_id = str(document_id)
    document_path = генератор.generated_dir / f"{document_id}.docx"
    if not document_path.exists():
        raise errors.NotFoundError("Документ не найден")

    # Имя файла — то же, что видит юрист в интерфейсе.
    сведения = генератор.document_meta(document_id)
    имя = str(сведения.get("document_name", "") or f"Судебный_акт_{document_id}")
    для_файла = имя.replace("\\", "_").replace("/", "_").replace(":", "_").replace('"', "").strip()
    имя_файла = f"{для_файла or ('Судебный_акт_' + document_id)}.docx"

    return FileResponse(path=str(document_path), filename=имя_файла, media_type=DOCX_MEDIA)


@router.post("/download-all-documents", summary="Скачать готовые акты архивом")
async def download_all_documents(request: schemas.ZipRequest, генератор: deps.Генератор):
    ids = deps.document_ids_from(request.document_ids)
    if not ids:
        raise errors.InputError("Не указаны ID документов")

    # download_path игнорируется: место сохранения выбирает диалог Electron.
    zip_path, имя = archive.build(генератор, ids)
    return FileResponse(path=str(zip_path), filename=имя, media_type="application/zip")


@router.get("/download-paths", summary="Куда можно сохранить документы")
async def get_download_paths():
    import paths as app_paths

    logger.info("Запрос на список путей для скачивания")
    return {
        "success": True,
        "paths": [
            {"name": "Рабочий стол", "path": str(Path.home() / "Desktop"),
             "description": "Сохранить на рабочий стол"},
            {"name": "Папка приложения", "path": str(app_paths.generated_dir()),
             "description": "Сохранить в рабочую папку приложения"},
            {"name": "Документы", "path": str(Path.home() / "Documents"),
             "description": "Сохранить в папку Документы"},
        ],
    }
