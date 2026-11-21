"""Чтение одного значения по его типу: один читатель на тип."""

import re
from decimal import Decimal
from typing import Optional

from money_utils import decimal_amount
from requisites_validation import (
    is_valid_inn,
    is_valid_kpp,
    is_valid_ogrn,
    is_valid_ogrnip,
    is_valid_snils,
)

_SPACES = "    "

# Ровно две цифры и слово «коп» обязательны, иначе «37 554 руб.» получило бы
# копейки из соседнего числа.
_RUB_KOP_RE = re.compile(
    r"^(?P<rub>\d[\d" + _SPACES + r" ]*)\s*руб(?:л\w*|\.)?\s*(?P<kop>\d{2})\s*коп\w*\.?$",
    re.IGNORECASE,
)

# Месяц полным словом: по корню «ма» месяцем становилось «мартобря».
_MONTHS = {
    "январь": 1, "января": 1, "февраль": 2, "февраля": 2, "март": 3, "марта": 3,
    "апрель": 4, "апреля": 4, "май": 5, "мая": 5, "июнь": 6, "июня": 6,
    "июль": 7, "июля": 7, "август": 8, "августа": 8, "сентябрь": 9, "сентября": 9,
    "октябрь": 10, "октября": 10, "ноябрь": 11, "ноября": 11,
    "декабрь": 12, "декабря": 12,
}
_WORD_DATE_RE = re.compile(
    r"^[«\"]?(\d{1,2})[»\"]?\s+([А-Яа-яЁё]+)\s+(\d{4})(?:\s*г\w*\.?)?$")
_NUM_DATE_RE = re.compile(
    r"^(\d{1,2})[ \t]*[.,/‐-][ \t]*(\d{1,2})[ \t]*[.,/‐-][ \t]*(\d{4})$")
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_CASE_RE = re.compile(
    r"^(?:[АA]\d{1,2}-\d+(?:-\d+)?/\d{2,4}"
    r"|\d{1,2}[А-Яа-я]{0,2}(?:-\d+){1,2}/\d{2,4}"
    r"|[А-Яа-я]{1,2}-\d+/\d{2,4})$")
_CONTRACT_NUMBER_RE = re.compile(r"^(?=[A-Za-zА-ЯЁа-яё0-9/.\-()]*\d)"
                                 r"[A-Za-zА-ЯЁа-яё0-9/.\-()]{2,60}$")


def read_money(value) -> Optional[Decimal]:
    """Сумма как число или None: разряды, оба десятичных знака, копейки словом."""
    text = re.sub(r"[" + _SPACES + r"]", " ", str(value or "")).strip()
    if not text:
        return None
    kop = _RUB_KOP_RE.match(text)
    if kop:
        rubles = re.sub(r"\D", "", kop.group("rub"))
        return Decimal(rubles) + Decimal(kop.group("kop")) / 100 if rubles else None
    text = re.sub(r"\s*(?:₽|руб(?:л\w*|\.)?|р\.)\s*$", "", text, flags=re.IGNORECASE)
    return decimal_amount(text.strip())


def read_date(value) -> Optional[str]:
    """Дата как ДД.ММ.ГГГГ или None: цифровая, ISO и словесная запись."""
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    if not text:
        return None
    iso = _ISO_DATE_RE.match(text)
    if iso:
        return _calendar(iso.group(3), iso.group(2), iso.group(1))
    num = _NUM_DATE_RE.match(text)
    if num:
        return _calendar(num.group(1), num.group(2), num.group(3))
    word = _WORD_DATE_RE.match(text)
    if word:
        month = _MONTHS.get(word.group(2).lower().replace("ё", "е"))
        if month:
            return _calendar(word.group(1), month, word.group(3))
    return None


def _calendar(day, month, year) -> Optional[str]:
    """Канон ДД.ММ.ГГГГ, если такой день в календаре есть."""
    from datetime import date
    try:
        exists = date(int(year), int(month), int(day))
    except ValueError:
        return None
    return f"{exists.day:02d}.{exists.month:02d}.{exists.year}"


def read_inn(value) -> Optional[str]:
    """ИНН из значения или None: проверяется контрольными разрядами."""
    digits = re.sub(r"\D", "", str(value or ""))
    return digits if is_valid_inn(digits) else None


def read_ogrn(value) -> Optional[str]:
    """ОГРН (13 цифр) или ОГРНИП (15) из значения, иначе None."""
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 13 and is_valid_ogrn(digits):
        return digits
    if len(digits) == 15 and is_valid_ogrnip(digits):
        return digits
    return None


def read_kpp(value) -> Optional[str]:
    """КПП из значения или None."""
    digits = re.sub(r"\D", "", str(value or ""))
    return digits if is_valid_kpp(digits) else None


def read_snils(value) -> Optional[str]:
    """СНИЛС как 123-456-789 01 или None."""
    digits = re.sub(r"\D", "", str(value or ""))
    if not is_valid_snils(digits):
        return None
    return f"{digits[0:3]}-{digits[3:6]}-{digits[6:9]} {digits[9:]}"


def read_case_number(value) -> Optional[str]:
    """Номер дела (А53-10433/2026, 2-3-2444/2025) или None."""
    text = re.sub(r"\s+", "", str(value or "")).lstrip("№")
    return text if _CASE_RE.match(text) else None


def read_contract_number(value) -> Optional[str]:
    """Номер договора или None. Цифра обязательна: иначе это слово."""
    text = str(value or "").strip().lstrip("№").strip()
    return text if _CONTRACT_NUMBER_RE.match(text) else None
