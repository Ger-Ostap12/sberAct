"""Фоновая проверка полей выбором кандидата: прогон задач по одной.

Задача — поле, фрагмент, вопрос и список кандидатов. Откуда они берутся,
решает карточка правил поля; здесь только прогон.
"""
import time

import value_readers
import value_scanners

from . import autofill, cards, client, field_queue, matching, quotes, verdict
from . import budget as budget_module


def _text_key(value):
    """Ключ сравнения для текстовых значений: формат снимается, значение — нет.

    Сравнивать ФИО и адреса голыми строками нельзя (кавычки, регистр, двойные
    пробелы), но и переписывать их по ключу мы не имеем права: в поле и в
    пометку идёт запись документа.
    """
    key = matching.norm(value)
    return key or None


# Читатель на тип значения: он же решает, что считать одним и тем же. Для
# реквизитов с контрольной суммой читатель её проверяет, и значение с битой
# суммой кандидатом не становится — сверять его не с чем.
_READERS = {
    "money": value_readers.read_money,
    "date": value_readers.read_date,
    "inn": value_readers.read_inn,
    "ogrn": value_readers.read_ogrn,
    "snils": value_readers.read_snils,
    "kpp": value_readers.read_kpp,
    "caseNumber": value_readers.read_case_number,
    "cadastral": _text_key,
    "fio": _text_key,
    "address": _text_key,
}


# Текст сверяется с допуском на запись: адрес с индексом и без, «г. Ростов» и
# «Ростов» — одно значение, и показывать это юристу расхождением нельзя.
FUZZY_KINDS = frozenset(("fio", "address", "cadastral"))


def agree(kind: str, свой, чужой) -> bool:
    """Одно ли это значение по сути типа. Запись при этом не меняется."""
    if свой in (None, "") or чужой in (None, ""):
        return False
    if kind in FUZZY_KINDS:
        return matching.fuzzy_match(str(свой), str(чужой))
    read = _READERS.get(kind)
    if read is None:
        return matching.norm(str(свой)) == matching.norm(str(чужой))
    ключ = read(свой)
    return ключ is not None and ключ == read(чужой)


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


def _fit_limit(found: list, parsed, limit: int, kind: str) -> list:
    """Обрезка по пределу так, чтобы значение разбора осталось в списке: без
    него модель не может с разбором согласиться."""
    kept = found[:limit]
    if any(agree(kind, text, parsed) for text, _value in kept):
        return kept
    for item in found[limit:]:
        if agree(kind, item[0], parsed):
            return kept[:limit - 1] + [item]
    return kept


def task_for(card, value, text: str, field=None):
    """Задача по карточке или None, если проверять нечего.

    `field` задаёт ключ поля на форме: у карточек массива он с индексом
    (`debtors[1].inn`), у плоских совпадает с полем карточки.
    """
    read = _READERS.get(card.kind)
    if read is None:
        return None
    parsed = read(value)
    if parsed is None or (card.kind == "money" and parsed == 0):
        # Нуль значит, что документ такой суммы не называл: спрашивать нечего.
        return None
    # Окно считается от ВХОЖДЕНИЯ ЗНАЧЕНИЯ, а метка только подтверждает, что
    # фрагмент про это поле: формулировок «в размере», «составляет», «остаток»
    # больше, чем можно перечислить, а запись суммы одна.
    for found in value_scanners.scan_all(text or "", (card.kind,)):
        if read(found.value) != parsed:
            continue
        fragment = cards.fragment_at(text, found.start, found.end,
                                     card.kind, card.need)
        if not card.anchor.search(fragment):
            continue
        candidates = _candidates(fragment, card.kind)
        kept = _fit_limit(candidates, str(value), card.limit, card.kind)
        if not any(agree(card.kind, text_value, value) for text_value, _v in kept):
            continue
        if len(kept) < card.need:
            # Выбора нет: ответ предопределён, подтверждать им нечего.
            continue
        return {"field": field or card.field, "fragment": fragment,
                "ask": card.ask, "kind": card.kind, "parsed": str(value),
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


def _items(result: dict, fields: dict, array: str) -> list:
    """Карточки массива: анализатор кладёт их то в результат, то в поля."""
    items = result.get(array)
    if not items:
        items = fields.get(array)
    return [i for i in (items or []) if isinstance(i, dict)]


def array_tasks(card, result: dict, fields: dict, text: str) -> list:
    """Задачи по карточкам массива. Ключ поля — с индексом, как в fieldQuality.

    Пустая ячейка массива не заполняется: подстановка идёт в плоское поле
    формы, и путь с индексом ею не проверен.
    """
    out = []
    for index, item in enumerate(_items(result, fields, card.array)[:card.items]):
        value = item.get(card.field)
        if value in (None, "", []):
            continue
        поле = "%s[%d].%s" % (card.array, index, card.field)
        task = task_for(card, value, text, field=поле)
        if task is not None:
            out.append(task)
    return out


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
        if card.array:
            tasks.extend(array_tasks(card, result, fields, text))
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


def run_checks(tasks, on_result, should_cancel=None, fields=None, budget=None,
               on_start=None):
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
        if on_start is not None:
            # Имя поля нужно форме: юрист должен видеть, что считается сейчас,
            # иначе фоновая работа выглядит зависанием.
            on_start(task.get("field"))
        started = time.monotonic()
        один = _one_check(task, fields)
        budget.note(time.monotonic() - started)
        on_result(один)
    return budget.stop_reason() if budget.spent >= budget.seconds else None


def _answer_index(answer, count: int):
    """Номер ответа или None. Дальше идёт только целое в пределах списка:
    транспорт может отдать что угодно, но выбор — это номер, а не текст."""
    if answer is None:
        return None
    index = answer.get("index")
    if isinstance(index, bool) or not isinstance(index, int):
        return None
    return index if 0 <= index <= count else None


def _verbatim(fragment: str, value):
    """Кандидат, дословно стоящий во фрагменте, или None. Значение поля всегда
    берётся из документа, поэтому недословное мы не принимаем вовсе."""
    if not value:
        return None
    return value if value in (fragment or "") else None


def _one_check(task: dict, fields=None) -> dict:
    """Одна проверка с исходом. Значение разбора не перезаписывается."""
    field = task.get("field")
    kind = task.get("kind")
    parsed_text = task.get("parsed")
    candidates = task.get("candidates") or []
    fragment = task.get("fragment") or ""
    answer = client.choose(fragment, task.get("ask") or "", candidates)
    index = _answer_index(answer, len(candidates))
    chosen = _verbatim(fragment, candidates[index - 1]) if index else None
    if index and chosen is None:
        index = None  # кандидат не дословен: молчим, а не несём чужой текст
    if task.get("empty"):
        outcome = _empty_outcome(fields or {}, field, kind, candidates, index, chosen)
    else:
        agrees = agree(kind, chosen, parsed_text)
        outcome = verdict.decide(index, agrees)
    return {"field": field, "index": index, "value": chosen,
            "parsed": parsed_text, "verdict": outcome,
            "logprob": None if answer is None else answer["logprob"],
            "issue": verdict.as_issue(field, outcome, parsed_text, chosen),
            "quality": verdict.as_quality(field, outcome),
            "fill": verdict.as_fill(field, outcome, _fill_value(kind, chosen)),
            "quotes": quotes.both(fragment, parsed_text, chosen, kind),
            "arithmetic": _arithmetic(fields, field, kind, parsed_text, chosen)}


def _arithmetic(fields, field, kind, parsed_text, chosen) -> dict:
    """Сходится ли итог с каждым из двух значений. Объективный довод для спора
    о сумме: с одним значением разбивка сходится с объявленным итогом, с другим
    нет. Для неденежных полей довода нет — там None."""
    if kind != "money" or field not in autofill.SUMMABLE:
        return None
    return {"parsed": autofill.arithmetic_confirms(fields or {}, field, parsed_text),
            "model": autofill.arithmetic_confirms(fields or {}, field, chosen)}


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
