"""Сборка приложения: источники, токен, журнал, роутеры и жизненный цикл."""
import asyncio
import contextlib
import logging

import api_token
import diagnostics
import log_safety
from core import logging_config, request_log
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from llm_api import router as llm_router
from services import converter_service, document_store

from api import deps
from api.routers.analysis import router as analysis_router
from api.routers.converter import router as converter_router
from api.routers.documents import router as documents_router
from api.routers.journal import router as journal_router
from api.routers.meta import router as meta_router

logger = logging.getLogger(__name__)

# Источники наших окон: прод грузится с file:// и даёт «null», dev — с :3000.
# Звёздочка вместе с allow_credentials пускала любую открытую страницу браузера.
ALLOWED_ORIGINS = [
    "null",
    "file://",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    # Обработчики uvicorn появляются позже импорта — чистку вешаем ещё раз.
    log_safety.install()
    for имя in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        log_safety.install(logging.getLogger(имя))
    # Сторож простоя: UI больше не гасит конвертер после каждого файла, память
    # возвращает этот таймер. Задача-демон, живёт столько же, сколько приложение.
    watchdog = asyncio.create_task(converter_service.idle_watchdog())
    # Уборка сгенерированных актов: без неё папка росла бесконечно.
    housekeeper = asyncio.create_task(document_store.cleanup_loop(deps.document_generator))
    try:
        yield
    finally:
        for task in (watchdog, housekeeper):
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

        # Ни конвертер, ни llama-server не должны переживать бэкенд:
        # осиротевший процесс держит гигабайты и порт.
        converter_service.kill()
        try:
            from llm import server as _llm_server
            _llm_server.stop()
        except Exception:
            logger.warning("не удалось остановить llama-server", exc_info=True)

        # Незавершённая подсказка держала выход интерпретатора (замер: 3226 мс
        # на трёхсекундной задаче) — Electron успевал убить бэкенд жёстко, мимо
        # этого самого хука.
        try:
            from llm_api import shutdown_executor
            shutdown_executor()
        except Exception:
            logger.warning("не удалось остановить пул LLM-подсказок", exc_info=True)

        with contextlib.suppress(Exception):
            await converter_service.close_client()


def create_app() -> FastAPI:
    app = FastAPI(
        title="SberAct Document Generator API",
        description="API для анализа заявлений и генерации судебных актов",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )

    @app.middleware("http")
    async def check_api_token(request: Request, call_next):
        """Запрос без токена отклоняется; preflight шлёт браузер сам."""
        if request.method != "OPTIONS" and not api_token.allowed(
            request.url.path, request.headers.get(api_token.HEADER, "")
        ):
            return JSONResponse({"detail": "Доступ к API без токена"}, status_code=401)
        return await call_next(request)

    api_token.warn_if_open()
    # Уровни, ротация файла и чистка ПДн — одним местом вместо basicConfig.
    logging_config.setup()
    # Порядок важен: журнал запросов должен быть ВНУТРИ диагностики, иначе он не
    # увидит incident_id, который та кладёт в состояние запроса.
    request_log.install(app)
    diagnostics.install(app, logging_config.log_dir())

    for router in (meta_router, analysis_router, documents_router,
                   journal_router, converter_router, llm_router):
        app.include_router(router)
    return app
