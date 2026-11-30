"""Журнал правок: пишется локально, наружу не уходит."""
import edit_journal
from fastapi import APIRouter
from fastapi.responses import Response
from pydantic import BaseModel

from api import errors

router = APIRouter(tags=["Журнал правок"], responses=errors.RESPONSES)


class JournalRows(BaseModel):
    """Строки журнала правок. Пишутся при генерации, живут только локально."""

    rows: list = []


@router.post("/journal", summary="Дописать строки в журнал правок")
async def journal_append(payload: JournalRows):
    записано = edit_journal.append(payload.rows)
    return {"written": записано, "path": str(edit_journal.path())}


@router.get("/journal", summary="Журнал правок текстом")
async def journal_text():
    """Для кнопки «Выгрузить журнал» в настройках."""
    return Response(content=edit_journal.read_text(),
                    media_type="text/plain; charset=utf-8")
