"""Разбор заявления: документом, текстом, а также извлечение и правка DOCX."""
import logging
import os
import tempfile
from typing import Optional

import llm_api
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from api import deps, errors

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Анализ"], responses=errors.RESPONSES)

DOCX_MEDIA = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _detect_upload_suffix(content: bytes) -> str:
    """Определяет формат по магическим байтам. PDF: %PDF-, DOCX: PK (ZIP)."""
    if content[:5] == b"%PDF-":
        return ".pdf"
    return ".docx"


def _with_llm_checks(analysis_result, llm_enabled: bool) -> dict:
    """Ответ анализа плюс номер фоновой проверки, если её удалось поставить.

    Форма проверки не ждёт: ответ уходит сразу, задача считается в фоне.
    """
    answer = {"success": True, "data": analysis_result}
    job_id = llm_api.start_checks(analysis_result, enabled=llm_enabled)
    if job_id:
        answer["llmCheckJobId"] = job_id
    return answer


class AnalyzeTextRequest(BaseModel):
    """Тело /analyze-text: плоский текст заявления (+ число страниц исходника)."""

    text: str
    page_count: Optional[int] = None
    llm: bool = True


@router.post("/analyze-document", summary="Разобрать заявление из файла")
async def analyze_document(анализатор: deps.Анализатор,
                           document: UploadFile = File(...), llm: bool = Form(True)):
    """Поддерживаются .docx и .pdf; генерация актов по-прежнему только в .docx."""
    logger.info("Запрос на анализ документа")
    try:
        filename_lower = (document.filename or "").lower()
        if not (filename_lower.endswith(".docx") or filename_lower.endswith(".pdf")):
            raise errors.InputError("Поддерживаются только файлы .docx и .pdf")

        # Формат определяем по магическим байтам: имя с клиента может врать.
        content = await document.read()
        if not content:
            raise errors.InputError("Файл пуст")
        with tempfile.NamedTemporaryFile(delete=False, suffix=_detect_upload_suffix(content)) as tmp_file:
            tmp_file.write(content)
            tmp_path = tmp_file.name

        try:
            def _run():
                with deps.ANALYSIS_LOCK:
                    return анализатор.analyze(tmp_path)

            analysis_result = await run_in_threadpool(_run)
            return _with_llm_checks(analysis_result, llm)
        finally:
            os.unlink(tmp_path)

    except ValueError as e:
        # Отказ по входу, а не сбой сервера; код выводится из исключения.
        logger.warning("Документ не разобран: %s", e)
        raise errors.from_input(e, "Не удалось обработать документ.") from e


@router.post("/analyze-text", summary="Разобрать заявление из готового текста")
async def analyze_text(request: AnalyzeTextRequest, анализатор: deps.Анализатор):
    """Путь конвертации: юрист правит распознанный текст, файла-источника нет.

    Формат ответа и отказов тот же, что у /analyze-document.
    """
    logger.info("Запрос на анализ текста")
    try:
        def _run():
            with deps.ANALYSIS_LOCK:
                return анализатор.analyze_from_text(
                    request.text, page_count=request.page_count
                )

        analysis_result = await run_in_threadpool(_run)
        return _with_llm_checks(analysis_result, request.llm)
    except ValueError as e:
        logger.warning("Документ не разобран: %s", e)
        raise errors.from_input(e, "Не удалось обработать документ.") from e


@router.post("/docx-text", summary="Текст DOCX тем же экстрактором, что и анализ")
async def docx_text(анализатор: deps.Анализатор, document: UploadFile = File(...)):
    """Тело, колонтитулы, надписи и сноски: в анализ уходит ровно то, что на экране."""
    try:
        content = await document.read()
        if not content:
            raise errors.InputError("Файл пуст")
        with tempfile.NamedTemporaryFile(delete=False, suffix=".docx") as tmp_file:
            tmp_file.write(content)
            tmp_path = tmp_file.name
        try:
            def _run():
                with deps.ANALYSIS_LOCK:
                    text = анализатор.extract_text(tmp_path)
                    # Секции — представление ТОГО ЖЕ текста для посекционного
                    # редактора; анализ работает с плоским text.
                    return text, анализатор.extract_sections(tmp_path)

            text, sections = await run_in_threadpool(_run)
            return {"success": True, "text": text, "sections": sections}
        finally:
            os.unlink(tmp_path)
    except ValueError as e:
        logger.warning("Документ не разобран: %s", e)
        raise errors.from_input(e, "Не удалось обработать документ.") from e


@router.post("/docx-apply-edits", summary="Вернуть DOCX с правками юриста")
async def docx_apply_edits(анализатор: deps.Анализатор,
                           document: UploadFile = File(...), edited_text: str = Form(...)):
    """Правки вставляются в исходную вёрстку: стили сохраняются.

    Строки вне тела документа (колонтитулы, надписи) в DOCX не переносятся.
    """
    from docx_edit import apply_text_edits

    content = await document.read()
    if not content:
        raise errors.InputError("Файл пуст")
    with tempfile.NamedTemporaryFile(delete=False, suffix=".docx") as tmp_file:
        tmp_file.write(content)
        tmp_path = tmp_file.name
    out_path = tmp_path + ".edited.docx"
    try:
        def _run():
            with deps.ANALYSIS_LOCK:
                original_text = анализатор.extract_text(tmp_path)
                doc = apply_text_edits(tmp_path, edited_text, original_text)
                doc.save(out_path)

        await run_in_threadpool(_run)
    finally:
        os.unlink(tmp_path)

    def _stream_and_cleanup():
        try:
            with open(out_path, "rb") as f:
                yield from f
        finally:
            os.unlink(out_path)

    return StreamingResponse(
        _stream_and_cleanup(),
        media_type=DOCX_MEDIA,
        headers={"Content-Disposition": 'attachment; filename="edited.docx"'},
    )
