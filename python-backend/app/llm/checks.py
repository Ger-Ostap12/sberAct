"""Фоновая проверка полей выбором кандидата: прогон задач по одной.

Задача — поле, фрагмент, вопрос и список кандидатов. Откуда они берутся,
решает карточка правил поля; здесь только прогон.
"""
import time

import value_readers
import value_scanners

from . import autofill, cards, client, field_queue, verdict
from . import budget as budget_module

_READERS = {"money": value_readers.read_money}


def _candidates(fragment: str, kind: str) -> list:
    """Значения нужного типа из фрагмента: по форме, без повторов, в порядке
    появления. Повтор по ЧИСЛУ, а не по записи: «1 000,00» и «1000.00» — одно."""
    read = _READERS[kind]
    out, seen = [], set()
    for found in value_scanners.scan_all(fragment, (kind,)):
        value = read(found.value)
        if value is None or value in seen:
            continue
        seen.add(value)
        out.append((found.value, value))
    return out


def _fit_limit(found: list, parsed, limit: int) -> list:
    """Обрезка по пределу так, чтобы значение разбора осталось в списке: без
    него модель не может с разбором согласиться."""
    kept = found[:limit]
    if any(value == parsed for _text, value in kept):
        return kept
    for item in found[limit:]:
        if item[1] == parsed:
            return kept[:limit - 1] + [item]
    return kept


def task_for(card, value, text: str):
    """Задача по карточке или None, если проверять нечего."""
    read = _READERS.get(card.kind)
    if read is None:
        return None
    parsed = read(value)
    if parsed is None or parsed == 0:
        # Нуль значит, что документ такой суммы не называл: спрашивать нечего.
        return None
    # Окно считается от ВХОЖДЕНИЯ ЗНАЧЕНИЯ, а метка только подтверждает, что
    # фрагмент про это поле: формулировок «в размере», «составляет», «остаток»
    # больше, чем можно перечислить, а запись суммы одна.
    for found in value_scanners.scan_all(text or "", (card.kind,)):
        if read(found.value) != parsed:
            continue
        fragment = cards.fragment_at(text, found.start, found.end)
        if not card.anchor.search(fragment):
            continue
        candidates = _candidates(fragment, card.kind)
        kept = _fit_limit(candidates, parsed, card.limit)
        if not any(kept_value == parsed for _text, kept_value in kept):
            continue
        return {"field": card.field, "fragment": fragment, "ask": card.ask,
                "kind": card.kind, "parsed": str(value),
                "candidates": [text_value for text_value, _value in kept]}
    return None


def task_for_empty(card, text: str):
    """Задача по пустому полю или None. Кандидат должен быть единственным:
    выбор из двух для пустого поля — это гадание, а не проверка."""
    if card.kind in cards.NEVER_FILLED_KINDS:
        return None
    for match in card.anchor.finditer(text or ""):
        fragment = cards.fragment_at(text, match.start(), match.end())
        candidates = _candidates(fragment, card.kind)
        if len(candidates) != 1:
            continue
        return {"field": card.field, "fragment": fragment, "ask": card.ask,
                "kind": card.kind, "parsed": None, "empty": True,
                "candidates": [candidates[0][0]]}
    return None


def collect_tasks(result: dict) -> list:
    """Задачи только по карточкам: нет карточки — поле не отдаётся вовсе."""
    result = result or {}
    fields = result.get("fields") or {}
    text = result.get("rawText") or ""
    tasks = []
    for card in cards.CARDS:
        if not card.enabled:
            # Поле без замера модели не отдаётся: включение решает 7.9.
            continue
        value = fields.get(card.field)
        if value in (None, "", []):
            task = task_for_empty(card, text)
        else:
            task = task_for(card, value, text)
        if task is not None:
            tasks.append(task)
    return tasks


def build_tasks(result: dict) -> list:
    """Задачи в порядке очереди: помеченные, резолютивные, многокандидатные, medium."""
    return field_queue.order_tasks(collect_tasks(result), result)


def run_checks(tasks, on_result, should_cancel=None, fields=None, budget=None):
    """Каждая проверка отдаётся вызывающему сразу, а не пачкой в конце: юрист
    читает форму сверху вниз и ждать весь прогон не должен.

    Возвращает причину досрочной остановки или None, если прогон дошёл до
    конца. Бюджет считается по факту: слабую машину видно по времени вызова,
    а не по её описанию.
    """
    budget = budget_module.Budget() if budget is None else budget
    for task in tasks or []:
        if should_cancel is not None and should_cancel():
            return None
        reason = budget.stop_reason()
        if reason:
            return reason
        started = time.monotonic()
        один = _one_check(task, fields)
        budget.note(time.monotonic() - started)
        on_result(один)
    return budget.stop_reason() if budget.spent >= budget.seconds else None


def _one_check(task: dict, fields=None) -> dict:
    """Одна проверка с исходом. Значение разбора не перезаписывается."""
    field = task.get("field")
    kind = task.get("kind")
    parsed_text = task.get("parsed")
    candidates = task.get("candidates") or []
    answer = client.choose(task.get("fragment") or "", task.get("ask") or "", candidates)
    index = None if answer is None else answer["index"]
    chosen = candidates[index - 1] if index else None
    read = _READERS.get(kind)
    if task.get("empty"):
        outcome = _empty_outcome(fields or {}, field, kind, candidates, index, chosen)
    else:
        agrees = bool(read and chosen is not None and read(chosen) == read(parsed_text))
        outcome = verdict.decide(index, agrees)
    return {"field": field, "index": index, "value": chosen,
            "parsed": parsed_text, "verdict": outcome,
            "logprob": None if answer is None else answer["logprob"],
            "issue": verdict.as_issue(field, outcome, parsed_text, chosen),
            "quality": verdict.as_quality(field, outcome),
            "fill": verdict.as_fill(field, outcome, _fill_value(kind, chosen))}


def _fill_value(kind, chosen):
    """Значение для подстановки в поле: денежный вид, а не запись документа."""
    return autofill.money_text(chosen) if kind == "money" else chosen


def _empty_outcome(fields: dict, field, kind, candidates: list, index, chosen) -> str:
    """Исход для пустого поля: либо подстановка по пяти условиям, либо тишина.

    Пометка пустому полю не нужна: оно и так пустое, и юрист это видит.
    """
    if chosen is None:
        return verdict.SILENT
    verified = autofill.arithmetic_confirms(fields, field, chosen)
    taken = autofill.value_taken(fields, field, chosen)
    if autofill.may_fill(kind, candidates, index, verified, taken):
        return verdict.FILLED
    return verdict.SILENT
