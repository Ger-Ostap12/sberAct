"""Строка журнала на каждый запрос: кто, что, с каким исходом и за сколько."""
import logging
import time

logger = logging.getLogger("sberact.request")

# Тело и строка запроса не пишутся: в них ПДн заявления.
MESSAGE = "request_id=%s method=%s path=%s status=%s duration_ms=%s"
SLOW_MS = 3000


def install(app):
    @app.middleware("http")
    async def access_log(request, call_next):
        начало = time.perf_counter()
        status = 500
        try:
            response = await call_next(request)
            status = response.status_code
            return response
        finally:
            прошло = round((time.perf_counter() - начало) * 1000)
            уровень = logging.WARNING if status >= 500 or прошло >= SLOW_MS else logging.INFO
            logger.log(
                уровень,
                MESSAGE,
                getattr(request.state, "incident_id", "") or "-",
                request.method,
                request.url.path,
                status,
                прошло,
            )
