"""Уборка сгенерированных актов: папка не должна расти бесконечно.

Реестр документов живёт в генераторе (`<id>.json` рядом с файлом и словарь в
памяти) — второго источника правды здесь намеренно нет.
"""
import asyncio
import logging
import os

from fastapi.concurrency import run_in_threadpool

logger = logging.getLogger(__name__)

MAX_AGE_H = int(os.environ.get("SBERACT_GENERATED_MAX_AGE_H", "24"))
CLEANUP_EVERY_S = 3600
# Первый проход — вскоре после старта, а не через час: основной мусор это
# наследство ПРОШЛЫХ запусков, а сессия юриста часто короче часа. Небольшая
# задержка нужна, чтобы уборка не соревновалась за диск с подъёмом приложения.
CLEANUP_FIRST_S = 60


async def cleanup_loop(generator) -> None:
    """Периодически сносит акты старше суток. Задача-демон, как сторож простоя."""
    delay = CLEANUP_FIRST_S
    while True:
        await asyncio.sleep(delay)
        delay = CLEANUP_EVERY_S
        try:
            # В тредпул: уборка ходит по диску, цикл событий держать нельзя.
            await run_in_threadpool(generator.cleanup_old_documents, MAX_AGE_H)
        except Exception:  # уборщик не имеет права уронить приложение
            logger.exception("Сбой уборки сгенерированных документов")
