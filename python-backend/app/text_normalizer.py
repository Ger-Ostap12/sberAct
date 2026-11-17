# -*- coding: utf-8 -*-
"""Канонизация ФОРМЫ текста перед сопоставлением.

Разбор не должен зависеть от типографики: то же заявление, набранное в другом
банке или прогнанное другим конвертером, отличается от корпуса кавычками и
видом тире, а не смыслом. Направление канонизации — к написанию, на котором
разбор доказанно работает: в паттернах 157 мест с «ёлочками», поэтому прямые
кавычки приводятся к ним, а не наоборот.

Замер (`tests/measure_format_robustness.py`) до этой правки: замена «ёлочек» на
прямые кавычки меняла результат у 25 документов из 65 — ехали название
кредитора, номер и дата договора, состав обязательств.

`raw_text` остаётся исходным: предпросмотр и построчная вставка правок в docx
работают с ним.
"""
import re
from typing import Optional

# Кавычки, которые конвертеры ставят вместо «ёлочек».
_QUOTE_LOOKALIKES = '"“”„‟″❝❞〝〞＂'
_QUOTE_RE = re.compile("[" + _QUOTE_LOOKALIKES + "]")
_WORDISH_RE = re.compile(r"[0-9A-Za-zА-Яа-яЁё]")
# Закрывающая кавычка бывает и перед этими символами, а не только перед пробелом.
_AFTER_CLOSE = ")»]}.,;:!?"
# Закрывающая кавычка стоит и после скобки: «Об ипотеке (залоге недвижимости)».
# Запятой здесь нет намеренно: кавычка между запятыми — мусор конвертера в
# адресе, сторону по ней определить нельзя.
_BEFORE_CLOSE = ")]}.;:!?»"
# Правовая форма прямо перед кавычкой — признак склейки конвертером.
_OPF_BEFORE_RE = re.compile(
    r"(?:ООО|ОАО|ПАО|НАО|ЗАО|АО|ИП|МКК|МФК|ПКО|КБ|НКО|АНО|СРО)$", re.IGNORECASE)

# Виды тире и дефиса. «Горизонтальная черта» (U+2015) типографски равна длинному
# тире, минус и варианты дефиса — обычному дефису. Короткое и длинное тире НЕ
# трогаем: паттерны держат оба, и в корпусе встречаются оба.
_DASH_LOOKALIKES = str.maketrans({
    "‐": "-",  # ‐
    "‑": "-",  # ‑
    "‒": "-",  # ‒
    "−": "-",  # −
    "―": "—",  # ―
})


def canonical_quotes(text: str) -> str:
    """Любые кавычки вокруг названия — «ёлочками», как в корпусе и паттернах.

    Сторону определяем по соседям, а не парностью: в названиях встречаются
    вложенные («КОНЦЕРН «САРМАТ») и непарные кавычки, и счёт по парам выдавал
    «КОНЦЕРН »САРМАТ«. Когда соседи ничего не говорят (кавычка между запятыми в
    мусорном адресе), символ остаётся как был.
    """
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
            # Между буквами кавычка бывает двух родов: склейка конвертера
            # («ООО"КОЛОР"») и мусор на месте запятой в адресе
            # («Ростовская обл„Шахты г.»). Открываем только после правовой
            # формы, иначе мусор превратился бы в значащую кавычку.
            if _OPF_BEFORE_RE.search(text[:match.start()]):
                inside = True
                return "«"
            if inside:
                inside = False
                return "»"
        return match.group(0)

    return _QUOTE_RE.sub(side, text)


# Дата через косую черту или дефис — там, где её ВВОДИТ датное слово. Контекст
# обязателен: «23/07/2014» после «№» — номер договора, а не дата, и подмена
# разделителя испортила бы номер. 204 паттерна проекта ждут дату с точками,
# поэтому дешевле привести текст, чем переписать каждый паттерн.
_DATE_IN_CONTEXT_RE = re.compile(
    r"(?<![№\w])(от|с|по|на|дата|датой|заключ\w*|выдан\w*|составлен\w*|подписан\w*"
    # Подпись поля с двоеточием — тоже датный контекст, но только если сама
    # подпись о дате: «Номер договора: 23/07/2014» — номер, и его не трогаем.
    r"|[А-Яа-яЁё\s]{0,25}?(?:дат|рожден|регистрац|публикац|смерт|брак|решени|приказ)"
    r"[А-Яа-яЁё\s]{0,25}?:)"
    # Точка в хвосте — конец предложения, а не часть числа. Продолжение цифрой,
    # точкой-цифрой или ещё одним разделителем означает, что это не дата, а
    # номер дела или счёта («2-3-2444/2025»).
    # Между словом и датой бывает перенос: конвертер рвёт так двухколоночную
    # шапку и строку таблицы.
    r"([ \t]*\r?\n?[ \t]*)(\d{1,2})[/‐-](\d{1,2})[/‐-](\d{4})(?![\d/-]|\.\d)",
    re.IGNORECASE,
)

# Дату пишут и до датного слова: «12/07/1980 года рождения», «12/07/2014 г.».
_DATE_BEFORE_WORD_RE = re.compile(
    r"(?<![\d№/-])(\d{1,2})[/‐-](\d{1,2})[/‐-](\d{4})(?![\d/-]|\.\d)"
    r"([ \t]*(?:года?\b|г\.|г\.р\.|рожден\w*))",
    re.IGNORECASE,
)


def _dotted(day: str, month: str, year: str) -> Optional[str]:
    """Дата в каноне или None, если такого дня, месяца или года не бывает."""
    d, m, y = int(day), int(month), int(year)
    if not (1 <= d <= 31 and 1 <= m <= 12 and 1900 <= y <= 2100):
        return None
    return f"{d:02d}.{m:02d}.{y}"


def canonical_dates(text: str) -> str:
    """Дата в датном контексте приводится к ДД.ММ.ГГГГ."""
    if not text:
        return text

    def after_word(match: "re.Match[str]") -> str:
        date = _dotted(match.group(3), match.group(4), match.group(5))
        return match.group(0) if date is None else match.group(1) + match.group(2) + date

    def before_word(match: "re.Match[str]") -> str:
        date = _dotted(match.group(1), match.group(2), match.group(3))
        return match.group(0) if date is None else date + match.group(4)

    text = _DATE_IN_CONTEXT_RE.sub(after_word, text)
    return _DATE_BEFORE_WORD_RE.sub(before_word, text)


# Значок рубля без слова: паттерны сумм держат «руб» в себе, и сумма с одним
# значком не находилась. Пару «₽ руб» не трогаем — её разбирает money_utils.
_RUBLE_SIGN_RE = re.compile(r"[ \t]*₽(?![ \t]*руб)", re.IGNORECASE)


def canonical_currency(text: str) -> str:
    """Одинокий значок рубля заменяется словом, как его пишет большинство."""
    if not text or "₽" not in text:
        return text
    return _RUBLE_SIGN_RE.sub(" руб.", text)


def canonical_dashes(text: str) -> str:
    """Минус и редкие дефисы — обычным дефисом, горизонтальная черта — тире."""
    if not text:
        return text
    return text.translate(_DASH_LOOKALIKES)


def canonical_form(text: str) -> str:
    """Весь набор канонизаций формы, применяемый к рабочей копии текста.

    Виды тире приводятся ПЕРВЫМИ: дату пишут и через знак минуса, и через
    редкий дефис, а разделитель даты разбирается уже по обычному дефису.
    """
    return canonical_currency(canonical_dates(canonical_dashes(canonical_quotes(text))))
