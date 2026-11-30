"""Отказы API одного вида: код, текст юристу и подсказка что делать.

Обработчик в `diagnostics` отдаёт словарь `detail` как есть, поэтому форма
ответа не меняется: `{"detail": {code, message, hint, incidentId}}`. Раньше код
и подсказку приходилось угадывать по тексту отказа регулярками.
"""
import diagnostics
from fastapi import HTTPException

ПОДСКАЗКА_ФОРМА = "Проверьте данные и выбранные действия."
ПОДСКАЗКА_КОНВЕРТЕР = "Повторите запуск конвертации. Если ошибка повторяется, сохраните отчёт."


class ApiError(HTTPException):
    """Основа отказов: несёт машинный код и текст, не требующий разбора."""

    status = 400
    code = "REQUEST_REJECTED"
    hint = ПОДСКАЗКА_ФОРМА

    def __init__(self, message, *, hint=None, code=None, status=None, **extra):
        detail = {
            "code": code or self.code,
            "message": message,
            "hint": hint or self.hint,
        }
        detail.update(extra)
        super().__init__(status_code=status or self.status, detail=detail)


class InputError(ApiError):
    """Запрос нельзя выполнить: пустой файл, нет обязательного поля."""

    status = 400
    code = "INVALID_INPUT"


class NotFoundError(ApiError):
    """Запрошенного документа или шаблона нет."""

    status = 404
    code = "NOT_FOUND"
    hint = "Сформируйте документ заново."


class ExtractionError(ApiError):
    """Текст документа прочитать не удалось."""

    status = 422
    code = "EXTRACTION_FAILED"
    hint = "Откройте документ в Word и сохраните заново в формате DOCX."


class TemplateNotFoundError(ApiError):
    """Для выбранных актов нет шаблонов."""

    status = 422
    code = "TEMPLATES_UNAVAILABLE"
    hint = "Проверьте комплект шаблонов приложения."


class ConverterUnavailableError(ApiError):
    """Конвертер не запущен или оборвал связь."""

    status = 503
    code = "CONVERTER_UNAVAILABLE"
    hint = ПОДСКАЗКА_КОНВЕРТЕР


class ConverterTimeoutError(ApiError):
    """Конвертер не ответил в отведённое время."""

    status = 504
    code = "CONVERTER_TIMEOUT"
    hint = ПОДСКАЗКА_КОНВЕРТЕР


def _пример(код, сообщение, подсказка):
    return {"detail": {"code": код, "message": сообщение, "hint": подсказка,
                       "incidentId": "0f1c…"}}


# Для OpenAPI: любая ручка может ответить этими отказами в одном и том же виде.
RESPONSES = {
    400: {"description": "Запрос нельзя выполнить",
          "content": {"application/json": {"example": _пример(
              "INVALID_INPUT", "Файл пуст", ПОДСКАЗКА_ФОРМА)}}},
    401: {"description": "Нет или неверен токен доступа",
          "content": {"application/json": {"example": {"detail": "Доступ к API без токена"}}}},
    404: {"description": "Документа нет",
          "content": {"application/json": {"example": _пример(
              "NOT_FOUND", "Документ не найден", "Сформируйте документ заново.")}}},
    422: {"description": "Данные не прошли проверку",
          "content": {"application/json": {"example": _пример(
              "INVALID_REQUEST", "Не заполнены обязательные поля.",
              "Проверьте заполнение формы.")}}},
    500: {"description": "Непредвиденный сбой; подробности только в журнале",
          "content": {"application/json": {"example": _пример(
              "UNEXPECTED_ERROR", "Не удалось выполнить операцию.",
              "Откройте «Подробности» и сохраните отчёт.")}}},
}


def from_input(exc, fallback):
    """Отказ по входу, код которого выведен из самого исключения.

    Битый архив, нет доступа, нет места — у каждого свой код и своя подсказка;
    общий `EXTRACTION_FAILED` на всё это терял причину.
    """
    code, message, hint = diagnostics.error_info(exc, fallback)
    return InputError(message, code=code, hint=hint)
