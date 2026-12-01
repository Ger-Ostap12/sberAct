"""Чистка персональных данных в журнале: ФИО, реквизиты, тело заявления.

Логи уровня INFO уходят в stderr, а Electron кладёт их в файл рядом с
приложением, поэтому чистить надо весь поток, а не только диагностику.
"""
import logging
import re

# Строка, в которой печатают поле или целиком данные документа: скрываем всю.
PRIVATE_PAYLOAD = re.compile(
    r"""requestData\s*:|(?:debtorName|applicantName|rawText|passportNumber|edited_text)["']?\s*[:=]"""
    r"""|Данные для замены|Очищенные данные|Полученные данные""",
    re.I,
)
# Границы по букве, а не только по цифре: внутри hex-идентификатора запроса
# попадается длинная цифровая часть, и без этого request_id уезжал в журнал
# изуродованным — связать строку с отчётом о сбое было нечем.
LONG_NUMBER = re.compile(r"(?<![0-9A-Za-z])\d{10,25}(?![0-9A-Za-z])")
PERSON_NAME = re.compile(r"\b[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\b")
USER_PATH = re.compile(r"(?i)([\\/]Users[\\/])[^\\/\s]+")

HIDDEN_PAYLOAD = "[содержимое заявления скрыто]"
HIDDEN_REQUISITE = "[реквизит скрыт]"
HIDDEN_NAME = "[ФИО скрыто]"


def redact(value):
    """Текст без ФИО, длинных номеров и строк с полями документа."""
    text = str(value)
    text = "\n".join(
        HIDDEN_PAYLOAD if PRIVATE_PAYLOAD.search(line) else line for line in text.split("\n")
    )
    text = USER_PATH.sub(r"\1[пользователь]", text)
    text = LONG_NUMBER.sub(HIDDEN_REQUISITE, text)
    text = PERSON_NAME.sub(HIDDEN_NAME, text)
    return text[:2000] + "\n[часть журнала сокращена]\n" + text[-9000:] if len(text) > 12000 else text


class RedactFilter(logging.Filter):
    """Чистит сообщение до того, как его увидит обработчик."""

    def filter(self, record):
        try:
            record.msg = redact(record.getMessage())
            record.args = ()
        except Exception:
            # Непечатаемое сообщение лучше спрятать целиком, чем пропустить ПДн.
            record.msg = HIDDEN_PAYLOAD
            record.args = ()
        return True


def install(logger=None):
    """Чистка на уровне ЗАПИСИ: обработчик, добавленный позже, её не обходит.

    Фильтра на обработчиках недостаточно: uvicorn и тесты добавляют свои уже
    после старта. Фильтр оставлен для тех, кто берёт `record.msg` напрямую.
    """
    старый = logging.getLogRecordFactory()
    if not getattr(старый, "_sberact_redacting", False):
        def factory(*args, **kwargs):
            record = старый(*args, **kwargs)
            record.getMessage = lambda: redact(logging.LogRecord.getMessage(record))
            return record

        factory._sberact_redacting = True
        logging.setLogRecordFactory(factory)

    root = logger if logger is not None else logging.getLogger()
    for handler in root.handlers:
        if not any(isinstance(f, RedactFilter) for f in handler.filters):
            handler.addFilter(RedactFilter())
