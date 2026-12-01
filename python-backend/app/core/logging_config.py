"""Единственная настройка журнала: уровень из окружения, ротация файла.

До этого уровень задавали три `basicConfig(INFO)` в модулях разбора: кто
импортирован первым, тот и решал за всё приложение.
"""
import logging
import os
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

import log_safety
import paths as app_paths

LEVEL_ENV = "SBERACT_LOG_LEVEL"
FILE_LEVEL_ENV = "SBERACT_LOG_FILE_LEVEL"
NAME = "backend.log"
MAX_BYTES = 2 * 1024 * 1024
BACKUPS = 2
FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"

# Библиотеки, пишущие строку на каждый вызов: конвертер проксируется через
# httpx, и его журнал запросов дублировал бы наш.
NOISY = ("httpx", "httpcore", "urllib3", "PIL", "matplotlib")

_installed = False


def level(env: str = LEVEL_ENV, default: int = logging.INFO) -> int:
    """Уровень из переменной окружения; мусорное значение не меняет исходный."""
    raw = os.environ.get(env, "").strip().upper()
    if not raw:
        return default
    значение = getattr(logging, raw, None)
    return значение if isinstance(значение, int) else default


def log_dir() -> Path:
    return app_paths.data_root() / "logs"


def file_handler(folder: Path) -> Optional[RotatingFileHandler]:
    """Файл журнала с ротацией; нет доступа к папке — работаем без файла."""
    try:
        folder.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            folder / NAME, maxBytes=MAX_BYTES, backupCount=BACKUPS, encoding="utf-8", delay=True
        )
    except OSError:
        return None
    handler.setFormatter(logging.Formatter(FORMAT, TIME_FORMAT))
    handler.setLevel(level(FILE_LEVEL_ENV, logging.INFO))
    handler.set_name("sberact-file")
    return handler


def setup(force: bool = False) -> Optional[Path]:
    """Поставить обработчики на корневой логгер. Повторный вызов ничего не делает."""
    global _installed
    if _installed and not force:
        return None
    root = logging.getLogger()
    root.setLevel(level())
    if not any(h.get_name() == "sberact-stream" for h in root.handlers):
        stream = logging.StreamHandler()
        stream.setFormatter(logging.Formatter(FORMAT, TIME_FORMAT))
        stream.set_name("sberact-stream")
        root.addHandler(stream)
    путь = None
    if not any(h.get_name() == "sberact-file" for h in root.handlers):
        handler = file_handler(log_dir())
        if handler is not None:
            root.addHandler(handler)
            путь = Path(handler.baseFilename)
    for имя in NOISY:
        logging.getLogger(имя).setLevel(max(root.level, logging.WARNING))
    # Чистка ПДн ставится сразу: журнал Electron попадает в файл службы.
    log_safety.install()
    _installed = True
    return путь
