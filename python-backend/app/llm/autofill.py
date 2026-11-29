"""Пять условий автозаполнения пустого поля. Нет всех пяти — поле остаётся пустым.

Единственное место, где слой пишет значение, а не только помечает. Поэтому
условия перечислены по одному и проверяются все: поле пустое, кандидат
единственный, значение подтверждено независимо, модель выбрала его, и оно не
занято другим полем.
"""
import finance_checks
import value_readers

from .cards import NEVER_FILLED_KINDS

# Копеечный зазор арифметики тот же, что у перекрёстных проверок финансов.
TOLERANCE = finance_checks._TOLERANCE

# Поля, которые документ складывает в объявленный итог. Только для них
# арифметика и является проверкой: у остальных сумма от значения не зависит.
SUMMABLE = frozenset(finance_checks._PART_FIELDS + finance_checks._DUTY_FIELDS)


def arithmetic_confirms(fields: dict, field: str, value) -> bool:
    """Складываются ли слагаемые с итогом, если поставить сюда это значение.

    Это и есть независимая проверка для сумм: документ сам назвал итог, и
    подстановка либо сходится с ним до копейки, либо нет. Поле обязано входить
    в сумму, а без него итог сходиться НЕ должен: иначе проверка пустая и
    подтверждает любое значение (замер 7.6 нашёл это на госпошлине).
    """
    if field not in SUMMABLE:
        return False
    total = finance_checks.amount((fields or {}).get("totalDebt"))
    if total is None:
        return False
    # Кандидат приходит записью документа, вместе с «руб.»: арифметика финансов
    # такую запись не читает, поэтому приводим число читателем значений.
    candidate = value_readers.read_money(value)
    if candidate is None or candidate <= 0:
        return False
    без_поля = dict(fields)
    без_поля[field] = ""
    base_without, duty_without, _ = finance_checks._parts(без_поля)
    if abs((base_without + duty_without) - total) < TOLERANCE:
        return False
    probe = dict(без_поля)
    probe[field] = str(candidate)
    base, duty, count = finance_checks._parts(probe)
    if count < 2:
        return False
    return abs((base + duty) - total) < TOLERANCE


def money_text(value):
    """Запись документа в денежный вид формы: в поле не должно попасть «руб.»."""
    number = value_readers.read_money(value)
    return None if number is None else finance_checks.fmt(float(number))


def value_taken(fields: dict, field: str, value) -> bool:
    """Стоит ли это же число в другом поле: тогда мы его у кого-то забираем."""
    number = value_readers.read_money(value)
    if number is None:
        return True
    for other, other_value in (fields or {}).items():
        if other == field:
            continue
        if value_readers.read_money(other_value) == number:
            return True
    return False


def may_fill(kind: str, candidates: list, index, verified: bool, taken: bool) -> bool:
    """Все пять условий сразу. ФИО, адрес и название организации — никогда."""
    if kind in NEVER_FILLED_KINDS:
        return False
    return bool(len(candidates or []) == 1 and index == 1 and verified and not taken)
