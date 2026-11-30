"""Общие части обработчиков: анализатор, генератор, шаблоны, локи, проверки.

Анализатор и генератор — одиночки на приложение: оба держат изменяемое
состояние (морфология, реестр документов, объект spaCy), поэтому и локи рядом.
"""
import threading
import uuid

from document_analyzer import DocumentAnalyzer
from document_generator import DocumentGenerator
from template_manager import TemplateManager

from api import errors

document_analyzer = DocumentAnalyzer()
document_generator = DocumentGenerator()
template_manager = TemplateManager()

# Разбор и генерация уезжают в тредпул, чтобы не блокировать цикл событий.
# Замер (сервер отдельным процессом, /health пингуется параллельно анализу):
# до — пик 1293 мс и 21 ответ за окно, после — пик 127 мс и 43 ответа.
#
# Но параллелизма здесь быть НЕ должно: анализатор и генератор держат общее
# изменяемое состояние, потокобезопасность которого не гарантирована.
ANALYSIS_LOCK = threading.Lock()
GENERATION_LOCK = threading.Lock()


def document_ids_from(raw) -> list:
    """Список идентификаторов из строки через запятую, только UUID.

    Идентификатор уезжает в имя файла (`<id>.docx`), поэтому непроверенное
    значение — это путь, которым можно выйти из папки сгенерированных актов.
    """
    ids = []
    for часть in str(raw or "").split(","):
        часть = часть.strip()
        if not часть:
            continue
        try:
            ids.append(str(uuid.UUID(часть)))
        except ValueError:
            raise errors.InputError("Неверный идентификатор документа")
    return ids
