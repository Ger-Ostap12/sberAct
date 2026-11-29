"""Фоновая проверка полей выбором кандидата: прогон задач по одной.

Задача — поле, фрагмент, вопрос и список кандидатов. Откуда они берутся,
решает карточка правил поля; здесь только прогон.
"""
from . import client, field_queue


def collect_tasks(result: dict) -> list:
    """Задачи проверки по карточкам правил полей. Карточек пока нет."""
    return []


def build_tasks(result: dict) -> list:
    """Задачи в порядке очереди: помеченные, резолютивные, многокандидатные, medium."""
    return field_queue.order_tasks(collect_tasks(result), result)


def run_checks(tasks, on_result, should_cancel=None) -> None:
    """Каждая проверка отдаётся вызывающему сразу, а не пачкой в конце: юрист
    читает форму сверху вниз и ждать весь прогон не должен."""
    for task in tasks or []:
        if should_cancel is not None and should_cancel():
            return
        candidates = task.get("candidates") or []
        answer = client.choose(task.get("fragment") or "", task.get("ask") or "", candidates)
        if answer is None:
            # Молчание слоя — тоже результат: поле проверено не было.
            on_result({"field": task.get("field"), "index": None,
                       "value": None, "logprob": None})
            continue
        index = answer["index"]
        on_result({"field": task.get("field"), "index": index,
                   "value": None if index == 0 else candidates[index - 1],
                   "logprob": answer["logprob"]})
