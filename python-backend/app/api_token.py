"""Доступ к API по токену: бэкенд слушает loopback, но его видит и браузер."""
import logging
import os
import secrets

logger = logging.getLogger(__name__)

HEADER = "X-SberAct-Token"
ENV = "SBERACT_API_TOKEN"

# Ручки без персональных данных: Electron пингует их до того, как узнал токен,
# а при обновлении — и вовсе чужой процесс.
OPEN_PATHS = frozenset(("/", "/health"))


def expected() -> str:
    """Токен, который должен прийти в заголовке; пусто — проверка выключена."""
    return (os.environ.get(ENV) or "").strip()


def required() -> bool:
    return bool(expected())


def allowed(path: str, token: str) -> bool:
    """Пускать ли запрос: открытые ручки и выключенная проверка — всегда."""
    if not required() or path in OPEN_PATHS:
        return True
    return secrets.compare_digest(token or "", expected())


def warn_if_open() -> None:
    """Один раз при старте сказать, что проверка выключена."""
    if not required():
        logger.warning(
            "%s не задан: API принимает запросы без токена. В установленном "
            "приложении токен выдаёт Electron.", ENV
        )
