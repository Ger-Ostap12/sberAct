"""Настройка журнала: уровень из окружения, ротация файла, отсутствие basicConfig."""
import io
import logging
import os
import sys
from pathlib import Path

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from core import logging_config  # noqa: E402


@pytest.fixture
def чистый_корень():
    """Корневой логгер без наших обработчиков: порядок тестов не должен мешать."""
    root = logging.getLogger()
    было = list(root.handlers), root.level
    for handler in было[0]:
        if (handler.get_name() or "").startswith("sberact-"):
            root.removeHandler(handler)
    logging_config._installed = False
    yield root
    for handler in list(root.handlers):
        if handler not in было[0]:
            root.removeHandler(handler)
            handler.close()
    root.handlers = было[0]
    root.setLevel(было[1])
    logging_config._installed = True


def test_уровень_по_умолчанию_info(monkeypatch):
    monkeypatch.delenv(logging_config.LEVEL_ENV, raising=False)
    assert logging_config.level() == logging.INFO


def test_уровень_из_окружения(monkeypatch):
    monkeypatch.setenv(logging_config.LEVEL_ENV, "debug")
    assert logging_config.level() == logging.DEBUG


def test_мусор_в_переменной_не_ломает_уровень(monkeypatch):
    # getattr(logging, "WARN") вернул бы строку-алиас, а "ЧТО-ТО" — ничего:
    # в обоих случаях нужен рабочий числовой уровень.
    monkeypatch.setenv(logging_config.LEVEL_ENV, "ЧТО-ТО")
    assert logging_config.level() == logging.INFO


def test_setup_ставит_поток_и_файл(tmp_path, monkeypatch, чистый_корень):
    monkeypatch.setenv("SBERACT_DATA_DIR", str(tmp_path))
    путь = logging_config.setup(force=True)
    assert путь is not None and путь.parent == tmp_path / "logs"
    имена = [h.get_name() for h in чистый_корень.handlers]
    assert "sberact-stream" in имена and "sberact-file" in имена


def test_запись_доходит_до_файла(tmp_path, monkeypatch, чистый_корень):
    monkeypatch.setenv("SBERACT_DATA_DIR", str(tmp_path))
    путь = logging_config.setup(force=True)
    logging.getLogger("tests.журнал").warning("проверка записи")
    for handler in чистый_корень.handlers:
        handler.flush()
    assert "проверка записи" in io.open(путь, encoding="utf-8").read()


def test_ротация_настроена(tmp_path, monkeypatch, чистый_корень):
    monkeypatch.setenv("SBERACT_DATA_DIR", str(tmp_path))
    logging_config.setup(force=True)
    файловый = [h for h in чистый_корень.handlers if h.get_name() == "sberact-file"][0]
    assert файловый.maxBytes == logging_config.MAX_BYTES
    assert файловый.backupCount == logging_config.BACKUPS


def test_нет_доступа_к_папке_журнала_не_валит_запуск(tmp_path):
    # Папка занята файлом: mkdir отказывает, приложение обязано подняться.
    занято = tmp_path / "logs"
    занято.write_text("не папка", encoding="utf-8")
    assert logging_config.file_handler(занято) is None


def test_повторный_setup_не_множит_обработчики(tmp_path, monkeypatch, чистый_корень):
    monkeypatch.setenv("SBERACT_DATA_DIR", str(tmp_path))
    logging_config.setup(force=True)
    было = len(чистый_корень.handlers)
    logging_config.setup(force=True)
    assert len(чистый_корень.handlers) == было


def test_шумные_библиотеки_приглушены(tmp_path, monkeypatch, чистый_корень):
    monkeypatch.setenv("SBERACT_DATA_DIR", str(tmp_path))
    logging_config.setup(force=True)
    assert logging.getLogger("httpx").level >= logging.WARNING


def test_basicConfig_больше_нет_в_модулях_разбора():
    # Кто импортирован первым, тот задавал уровень всему приложению.
    for имя in ("document_analyzer.py", "document_generator.py", "template_manager.py"):
        текст = io.open(Path(APP) / имя, encoding="utf-8").read()
        assert "basicConfig" not in текст, имя
