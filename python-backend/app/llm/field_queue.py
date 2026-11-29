"""Порядок проверки полей: что отдавать модели первым.

Замер 7.3.0: на документ приходится около 39 заполненных полей, одна проверка
идёт 2,8 с — весь прогон больше полутора минут. Поэтому порядок и важен: юрист
должен получить сомнительное поле первым, а не тогда, когда дочитал форму.
"""
from .resolutive_fields import RESOLUTIVE_FIELDS

# Очереди по убыванию важности: помеченные разбором, печатаемые в
# резолютивной части, с несколькими кандидатами, обычные medium, остальные.
MARKED, RESOLUTIVE, MANY_CANDIDATES, MEDIUM, REST = range(5)


def _queue(field, candidates: list, marked: set, quality: dict) -> int:
    if field in marked:
        return MARKED
    if field in RESOLUTIVE_FIELDS:
        return RESOLUTIVE
    if len(candidates) > 1:
        return MANY_CANDIDATES
    if (quality.get(field) or {}).get("level") == "medium":
        return MEDIUM
    return REST


def order_tasks(tasks, result: dict) -> list:
    """Задачи в порядке очереди. Внутри очереди раньше идут те, у кого больше
    кандидатов: больше кандидатов — больше неоднозначность. Дальше сохраняется
    порядок, в котором задачи пришли."""
    result = result or {}
    marked = {i.get("field") for i in (result.get("fieldIssues") or [])
              if isinstance(i, dict) and i.get("field")}
    quality = result.get("fieldQuality") or {}
    keyed = []
    for position, task in enumerate(tasks or []):
        candidates = task.get("candidates") or []
        keyed.append(((_queue(task.get("field"), candidates, marked, quality),
                       -len(candidates), position), task))
    keyed.sort(key=lambda row: row[0])
    return [task for _key, task in keyed]
