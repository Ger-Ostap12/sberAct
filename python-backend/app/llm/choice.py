"""Выбор номера кандидата: вопрос, грамматика ответа, разбор ответа.

Чистые функции без зависимостей, как windows.py: модуль должны одинаково
видеть оба venv. Транспорт живёт в client.py.
"""
import re

SYSTEM = "Ты выбираешь номер варианта из списка. Ответ — только число."

# Ноль — «ни один не подходит». Замер 7.1.0: сама модель ноль не называет
# никогда, поэтому вариант всегда стоит в списке явной строкой.
ABSTAIN = 0

_DIGITS_RE = re.compile(r"^\d{1,2}$")


def answer_grammar(count: int) -> str:
    """GBNF ответа: перечисление номеров, а не диапазон цифр. Перечисление
    держит двузначные номера и не даёт выйти за список по построению."""
    if count < 1:
        raise ValueError("нужен хотя бы один кандидат")
    return "root ::= (%s)" % " | ".join('"%d"' % i for i in range(count + 1))


def build_question(fragment: str, ask: str, candidates: list) -> str:
    """Фрагмент, вопрос карточки поля и нумерованный список кандидатов."""
    if not candidates:
        raise ValueError("нужен хотя бы один кандидат")
    options = "\n".join("%d. %s" % (i + 1, c) for i, c in enumerate(candidates))
    return ("Фрагмент:\n«%s»\n\n%s\n%s\n%d. ни одно из перечисленных\n"
            "Ответь одним числом." % (fragment, ask, options, ABSTAIN))


def read_answer(raw, count: int):
    """Номер из ответа или None. Молчание на всём, что не точный номер из
    списка: грамматика может быть не применена старым сервером."""
    text = (raw or "").strip().rstrip(".")
    if not _DIGITS_RE.match(text):
        return None
    number = int(text)
    return number if 0 <= number <= count else None
