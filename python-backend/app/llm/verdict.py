"""Что делать с ответом модели. Значение разбора не перезаписывается никогда.

Совпало — доверие выше; другой кандидат — пометка с двумя значениями;
ноль — «сомнительно»; молчание — ничего. Решение чистое, без побочных действий.
"""
CONFIRMED = "confirmed"
DIFFERENT = "different"
DOUBTFUL = "doubtful"
SILENT = "silent"

CONFIRMED_REASON = "значение подтверждено независимой проверкой"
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
    """Запись доверия или None. Высокое доверие даётся только совпадению."""
    if outcome != CONFIRMED:
        return None
    return {"field": field, "level": "high", "reasons": [CONFIRMED_REASON],
            "source": "llm-check"}
