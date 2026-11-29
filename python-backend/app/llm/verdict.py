"""Что делать с ответом модели. Значение разбора не перезаписывается никогда.

Совпало — доверие выше; другой кандидат — пометка с двумя значениями;
ноль — «сомнительно»; молчание — ничего. Решение чистое, без побочных действий.
"""
CONFIRMED = "confirmed"
DIFFERENT = "different"
DOUBTFUL = "doubtful"
SILENT = "silent"
FILLED = "filled"

CONFIRMED_REASON = "значение подтверждено независимой проверкой"
FILL_REASON = "пустое поле заполнено проверкой: сумма сошлась с итогом"
DIFFERENT_REASON = "независимая проверка указала другое значение: {model}"
DOUBTFUL_REASON = "независимая проверка не нашла это значение в документе"


def decide(index, agrees: bool) -> str:
    """Исход проверки по номеру ответа. Ноль — «ни один не подходит»."""
    if index is None:
        return SILENT
    if index == 0:
        return DOUBTFUL
    return CONFIRMED if agrees else DIFFERENT


def as_issue(field: str, outcome: str, parsed, model_value):
    """Пометка в форме `fieldIssues` или None. Поле не чистится: `cleared`
    всегда False — значение разбора остаётся на месте, юрист решает сам."""
    if outcome == DIFFERENT:
        reason = DIFFERENT_REASON.format(model=model_value)
    elif outcome == DOUBTFUL:
        reason = DOUBTFUL_REASON
    else:
        return None
    return {"field": field, "reason": reason, "value": parsed, "cleared": False}


def as_quality(field: str, outcome: str):
    """Запись доверия или None. Высокое доверие — совпадению и подстановке:
    и то и другое подтверждено независимо от паттерна."""
    if outcome == CONFIRMED:
        reason = CONFIRMED_REASON
    elif outcome == FILLED:
        reason = FILL_REASON
    else:
        return None
    return {"field": field, "level": "high", "reasons": [reason],
            "source": "llm-check"}


def as_fill(field: str, outcome: str, value):
    """Значение для пустого поля или None. Единственное место, где слой что-то
    предлагает вписать, и только при всех пяти условиях сразу."""
    if outcome != FILLED or value in (None, ""):
        return None
    return {"field": field, "value": value, "reason": FILL_REASON}
