"""Канонизация формы текста в рабочей копии: кавычки, тире, дата, валюта."""

import re
from typing import Optional

_QUOTE_LOOKALIKES = '"“”„‟″❝❞〝〞＂'
_QUOTE_RE = re.compile("[" + _QUOTE_LOOKALIKES + "]")
_WORDISH_RE = re.compile(r"[0-9A-Za-zА-Яа-яЁё]")
_AFTER_CLOSE = ")»]}.,;:!?"

# Запятой тут нет намеренно: кавычка между запятыми — мусор в адресе.
_BEFORE_CLOSE = ")]}.;:!?»"
_OPF_BEFORE_RE = re.compile(
    r"(?:ООО|ОАО|ПАО|НАО|ЗАО|АО|ИП|МКК|МФК|ПКО|КБ|НКО|АНО|СРО)$", re.IGNORECASE)

# Короткое и длинное тире не трогаем: паттерны держат оба.
_DASH_LOOKALIKES = str.maketrans({
    "‐": "-",
    "‑": "-",
    "‒": "-",
    "−": "-",
    "―": "—",
})

# Датный контекст обязателен: «23/07/2014» после «№» — номер договора.
_DATE_IN_CONTEXT_RE = re.compile(
    r"(?<![№\w])(от|с|по|на|дата|датой|заключ\w*|выдан\w*|составлен\w*|подписан\w*"
    r"|[А-Яа-яЁё\s]{0,25}?(?:дат|рожден|регистрац|публикац|смерт|брак|решени|приказ)"
    r"[А-Яа-яЁё\s.]{0,25}?[:—–])"
    r"([ \t]*\r?\n?[ \t]*)(\d{1,2})[/‐-](\d{1,2})[/‐-](\d{4})(?![\d/-]|\.\d)",
    re.IGNORECASE,
)
_DATE_BEFORE_WORD_RE = re.compile(
    r"(?<![\d№/-])(\d{1,2})[/‐-](\d{1,2})[/‐-](\d{4})(?![\d/-]|\.\d)"
    r"([ \t]*(?:года?\b|г\.|г\.р\.|рожден\w*))",
    re.IGNORECASE,
)

# Дата без датного слова рядом: так она стоит отдельным значением в ячейке.
# Только косая черта и только календарное значение, иначе это номер.
_DATE_ALONE_RE = re.compile(r"(?<![\w№/-])(\d{1,2})/(\d{1,2})/(\d{4})(?![\d/-]|\.\d)")
_NUMBER_WORD_BEFORE_RE = re.compile(
    r"(?:№|\bN|\bп\.|\bпп\.|\bст\.|\bсч\.|\bпункт\w*|\bподпункт\w*|\bстать\w*"
    r"|\bсч[её]т\w*|\bномер\w*|\bдел[оуая]\w*|\bприказ\w*)[ \t]*$", re.IGNORECASE)

_MONTH_FORMS = {}
for _i, _stem in enumerate(("январ", "феврал", "март", "апрел", "ма", "июн",
                            "июл", "август", "сентябр", "октябр", "ноябр", "декабр"),
                           start=1):
    for _end in (("й", "я") if _stem == "ма" else ("ь", "я", "")):
        _MONTH_FORMS[_stem + _end] = _i

_WORD_DATE_RE = re.compile(
    r"(?<![\d\w])[«\"]?(\d{1,2})[»\"]?[ \t]+([А-Яа-яЁё]{3,10})[ \t]+(\d{4})"
    r"(?=[ \t]*(?:г\w*\.?|\W|$))",
    re.IGNORECASE,
)

# Пару «₽ руб» разбирает money_utils, здесь только одинокий значок.
_RUBLE_SIGN_RE = re.compile(r"[ \t]*₽(?![ \t]*руб)", re.IGNORECASE)


def canonical_quotes(text: str) -> str:
    """Кавычки — «ёлочками». Сторона по соседям: пары бывают вложенные и непарные."""
    if not text:
        return text
    inside = False

    def side(match: "re.Match[str]") -> str:
        nonlocal inside
        prev = text[match.start() - 1] if match.start() else ""
        nxt = text[match.end()] if match.end() < len(text) else ""
        prev_word = bool(_WORDISH_RE.match(prev)) if prev else False
        next_word = bool(_WORDISH_RE.match(nxt)) if nxt else False
        if next_word and not prev_word:
            inside = True
            return "«"
        if prev_word and (not next_word or nxt in _AFTER_CLOSE):
            inside = False
            return "»"
        if prev in _BEFORE_CLOSE and not next_word:
            inside = False
            return "»"
        if prev_word and next_word:
            # Между буквами открываем только после правовой формы: иначе мусор
            # «Ростовская обл„Шахты» стал бы значащей кавычкой.
            if _OPF_BEFORE_RE.search(text[:match.start()]):
                inside = True
                return "«"
            if inside:
                inside = False
                return "»"
        return match.group(0)

    return _QUOTE_RE.sub(side, text)


def canonical_dashes(text: str) -> str:
    """Минус и редкие дефисы — дефисом, горизонтальная черта — тире."""
    if not text:
        return text
    return text.translate(_DASH_LOOKALIKES)


def canonical_dates(text: str) -> str:
    """Дата в датном контексте — к ДД.ММ.ГГГГ."""
    if not text:
        return text

    def after_word(match: "re.Match[str]") -> str:
        date = _dotted(match.group(3), match.group(4), match.group(5))
        return match.group(0) if date is None else match.group(1) + match.group(2) + date

    def before_word(match: "re.Match[str]") -> str:
        date = _dotted(match.group(1), match.group(2), match.group(3))
        return match.group(0) if date is None else date + match.group(4)

    def word_month(match: "re.Match[str]") -> str:
        month = _MONTH_FORMS.get(match.group(2).lower().replace("ё", "е"))
        if month is None:
            return match.group(0)
        date = _dotted(match.group(1), month, match.group(3))
        return match.group(0) if date is None else date

    text = _DATE_IN_CONTEXT_RE.sub(after_word, text)
    text = _DATE_BEFORE_WORD_RE.sub(before_word, text)
    text = _dates_standing_alone(text)
    return _WORD_DATE_RE.sub(word_month, text)


def _dates_standing_alone(text: str) -> str:
    """Одиночная дата через косую черту. После «№» и слова-номера не трогаем."""
    def replace(match: "re.Match[str]") -> str:
        if _NUMBER_WORD_BEFORE_RE.search(text[max(0, match.start() - 24):match.start()]):
            return match.group(0)
        date = _dotted(match.group(1), match.group(2), match.group(3))
        return match.group(0) if date is None else date

    return _DATE_ALONE_RE.sub(replace, text)


def _dotted(day, month, year) -> Optional[str]:
    """Канон ДД.ММ.ГГГГ или None, если такого дня, месяца или года не бывает."""
    d, m, y = int(day), int(month), int(year)
    if not (1 <= d <= 31 and 1 <= m <= 12 and 1900 <= y <= 2100):
        return None
    return f"{d:02d}.{m:02d}.{y}"


def canonical_currency(text: str) -> str:
    """Одинокий значок рубля — словом, как пишет большинство."""
    if not text or "₽" not in text:
        return text
    return _RUBLE_SIGN_RE.sub(" руб.", text)


def canonical_form(text: str) -> str:
    """Весь набор канонизаций. Тире раньше даты: разделителем бывает минус."""
    return canonical_currency(canonical_dates(canonical_dashes(canonical_quotes(text))))
