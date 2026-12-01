"""Извлечение ФИО должника/ответчика — гибрид: позиционный regex + Natasha-фолбэк.

Контекст: в заявлениях имя должника лежит сразу после заголовка блока
("Ответчик:", "Ответчики:", "Должник:") отдельной строкой, перед "Дата рождения":

Позиционный разбор берёт имя детерминированно (включая КАПС-написание и
множественное "Ответчики"). Natasha NER подключается ТОЛЬКО как запасной вариант,
если позиционный разбор не нашёл имя, — на КАПС-именах и фамилиях-омонимах
NER ненадёжна, поэтому она вторична.
Оффлайн: natasha грузится лениво; при её отсутствии модуль продолжает работать
на одном regex (graceful fallback).
"""
import logging
import re
from functools import lru_cache
from typing import Any, Optional, Tuple

logger = logging.getLogger(__name__)

# Заголовки блока должника/ответчика (учитываем "Ответчики" мн. ч.).
_HEADER_RE = r"(?:Ответчик(?:и)?|Должник|Заёмщик|Заемщик)"

# Слова, которые не могут быть частью ФИО (если встретились в строке — это не имя).
_STOP_WORDS = {
    "ИНН", "ОГРН", "ОГРНИП", "КПП", "СНИЛС", "ПАСПОРТ", "ПАО", "ООО", "АО",
    "ЗАО", "ОАО", "БАНК", "МЕСТО", "ДАТА", "АДРЕС", "ТЕЛЕФОН", "EMAIL",
    "ОБЯЗАТЕЛЬСТВА", "ОБЯЗАТЕЛЬСТВО", "СУД", "ИСТЕЦ", "ПРЕДСТАВИТЕЛЬ",
    "РОЖДЕНИЯ", "НАХОЖДЕНИЯ", "РЕГИСТРАЦИИ", "ПОРУЧИТЕЛЬ", "КРЕДИТОР",
    "ОТДЕЛЕНИЕ", "ФИЛИАЛ", "СОГЛАСНО", "ДОГОВОР", "СЕРИЯ", "ВЫДАН",
    "ИСКОВОЕ", "ЗАЯВЛЕНИЕ",
}

# Токен ФИО: слово с заглавной (Titlecase ИЛИ КАПС), допускаем дефис.
_NAME_TOKEN_RE = re.compile(r"^[А-ЯЁ][А-ЯЁа-яё]*(?:-[А-ЯЁ][А-ЯЁа-яё]*)?$")
# Девичья фамилия в скобках: "(КУЛЕМЗИНА)".
_PAREN_TOKEN_RE = re.compile(r"^\([А-ЯЁ][А-ЯЁа-яё\-]*\)$")


@lru_cache(maxsize=2048)
def _looks_like_fio(line: str) -> bool:
    """Проверяет, что строка похожа на ФИО физлица (2–5 слов, без цифр/стоп-слов)."""
    line = line.strip().strip(",")
    if not line or any(ch.isdigit() for ch in line):
        return False
    from org_normalizer import is_org_name

    if is_org_name(line):
        return False
    tokens = line.split()
    if not (2 <= len(tokens) <= 5):
        return False
    upper_tokens = {re.sub(r"[^А-ЯЁ]", "", t.upper()) for t in tokens}
    if upper_tokens & _STOP_WORDS:
        return False
    for tok in tokens:
        if not (_NAME_TOKEN_RE.match(tok) or _PAREN_TOKEN_RE.match(tok)):
            return False
    # Обычные словарные слова без признаков имени не образуют ФИО.
    # Неизвестные словарю иностранные имена остаются допустимыми.
    from morph_utils import get_name_morph

    morph = get_name_morph()
    if morph:
        words = [t.strip("()") for t in tokens]
        parses = [morph.parse(word) for word in words]
        personal = any(
            p.is_known and {"Name", "Surn", "Patr"} & set(p.tag.grammemes) for variants in parses for p in variants
        )
        known_words = sum(morph.word_is_known(word) for word in words)
        if not personal and known_words >= max(2, len(words) - 1):
            return False
    return True


def is_person_name(value: str) -> bool:
    """Публичная проверка: похоже ли значение на ФИО физлица."""
    return _looks_like_fio(value or "")


# Несовершеннолетний со-ответчик записывается как «<ФИО ребёнка> в лице законного
# представителя <ФИО представителя>». Такая строка не проходит _looks_like_fio
# (лишние слова-связки), поэтому распознаём её отдельным паттерном — вся строка
# целиком идёт в поле ФИО ответчика (по требованию: связка сохраняется как есть).
_NAME_SEQ_RE = r"[А-ЯЁ][А-ЯЁа-яё]*(?:-[А-ЯЁ][А-ЯЁа-яё]*)?(?:\s+[А-ЯЁ][А-ЯЁа-яё]*(?:-[А-ЯЁ][А-ЯЁа-яё]*)?){1,3}"
_LEGAL_REP_RE = re.compile(
    rf"^(?P<child>{_NAME_SEQ_RE})\s+[Вв]\s+лице\s+законного\s+представител\w*\s+"
    rf"(?P<guardian>{_NAME_SEQ_RE})\s*$"
)


def _represented_minor_name(line: str):
    """Если строка — «<ребёнок> в лице законного представителя <ФИО>», возвращает
    нормализованную строку целиком (обе части Titlecase); иначе None."""
    m = _LEGAL_REP_RE.match(line.strip().strip(","))
    if not m:
        return None
    child = _normalize_fio(m.group("child"))
    guardian = _normalize_fio(m.group("guardian"))
    return f"{child} в лице законного представителя {guardian}"


def _normalize_fio(line: str) -> str:
    """Приводит ФИО к виду 'Фамилия Имя Отчество' (Titlecase, с сохранением скобок/дефисов)."""
    line = line.strip().strip(",")
    out = []
    for tok in line.split():
        if tok.startswith("("):
            inner = tok[1:-1]
            out.append("(" + _titlecase_word(inner) + ")")
        else:
            out.append(_titlecase_word(tok))
    return " ".join(out)


def _titlecase_word(word: str) -> str:
    """Каждую часть слова (через дефис) с заглавной, остальное строчными."""
    return "-".join(p.capitalize() for p in word.split("-"))


def _person_name_prefix(line):
    """Отделяет реквизиты строки, не удаляя девичью фамилию."""
    candidate = re.sub(
        r"\s*\((?=[^)]*(?:дата\s+рождения|место\s+рождения|\bИНН\b|"
        r"\bСНИЛС\b|\bОГРН\w*|паспорт)).*$",
        "",
        line,
        flags=re.IGNORECASE,
    )
    return re.split(
        r",|\t|\s{2,}|\bИНН\b|\bСНИЛС\b|\bОГРН\w*|\d",
        candidate,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0].strip()


def explicit_debtor_name(text):
    """Единственное ФИО из явной метки надёжнее имени из общей шапки."""
    from label_synonyms import DEBTOR_HEADER_LABELS
    from party_name_parser import PartyNameCandidate, labelled_blocks

    candidates = []
    for label, block in labelled_blocks(text, DEBTOR_HEADER_LABELS):
        # Множественных ответчиков собирает отдельный парсер карточек.
        first = next((line.strip() for line in block.splitlines() if line.strip()), "")
        candidate = _person_name_prefix(first)
        # Усечённое имя из двух слов и приписка к ФИО не дают высокой уверенности.
        plain = re.sub(r"\([^)]*\)", "", candidate).split()
        if len(plain) != 3 or not _looks_like_fio(candidate):
            continue
        # Не сворачиваем блок с несколькими физлицами к первому имени.
        if any(_looks_like_fio(_person_name_prefix(line.strip())) for line in block.splitlines()[1:]):
            continue
        name = _normalize_fio(candidate)
        candidates.append(PartyNameCandidate(name, f"header:{label}"))
    names = {candidate.name for candidate in candidates}
    return candidates[0] if len(names) == 1 else None


def extract_debtor_name(text: str):
    """Возвращает ФИО должника/ответчика (Titlecase) или None.

    1) Позиционный разбор: первая «похожая на ФИО» строка после заголовка блока.
    2) Если не нашлось — Natasha NER по окну блока (запасной вариант).
    """
    if not text:
        return None

    for hdr in (r"(?:Ответчик(?:и)?|Должник)", r"(?:Заёмщик|Заемщик)"):
        for m in re.finditer(rf"{hdr}\s*:?[ \t]*\n*[ \t]*([^\n]+)", text, re.IGNORECASE):
            candidate = m.group(1).strip()
            # Срезаем канцелярский префикс строки «На № …» (поле бланка перед ФИО):
            # «На № Базов Георгий Николаевич» -> «Базов Георгий Николаевич».
            candidate = re.sub(r"^(?:На\s*№|№)\s*", "", candidate).strip()
       
            candidate = re.sub(
                r"\s*\((?=[^)]*(?:дата\s+рождения|место\s+рождения|\bИНН\b|\bСНИЛС\b|"
                r"\bОГРН\w*|паспорт)).*$",
                "", candidate, flags=re.IGNORECASE,
            ).strip()
            candidate = re.split(
                r"\t|\s{2,}|\bИНН\b|\bСНИЛС\b|\bОГРН\w*|\d",
                candidate, maxsplit=1, flags=re.IGNORECASE,
            )[0].strip()
            if _looks_like_fio(candidate):
                name = _normalize_fio(candidate)
                logger.debug(f"ФИО должника (позиционно): {name}")
                return name

    # Natasha-фолбэк по окну после первого заголовка блока.
    header_match = re.search(_HEADER_RE + r"\s*:?", text, re.IGNORECASE)
    if header_match:
        window = text[header_match.end(): header_match.end() + 300]
        name = _natasha_person(window)
        if name:
            logger.debug(f"ФИО должника (Natasha-фолбэк): {name}")
            return name

    return None


def _debtor_block(text: str) -> str:
    """Возвращает запись ТОЛЬКО основного должника (от его имени до его адреса).

    Скоуп критичен: в блоке «Ответчики:» бывает несколько со-ответчиков, а ниже —
    представитель истца со своим СНИЛС/паспортом. Реквизиты основного должника
    (дата/место рождения, СНИЛС) лежат между его именем и его «Адрес регистрации»;
    данные следующих лиц (вторая «Дата рождения» и далее) сюда попадать не должны.
    """
    m = re.search(_HEADER_RE + r"\s*:", text, re.IGNORECASE)
    if not m:
        return ""
    rest = text[m.end():]
    stops = []
    births = [mm.start() for mm in re.finditer(r"Дата\s+рождения", rest, re.IGNORECASE)]
    if len(births) >= 2:
        stops.append(births[1])
    body = re.search(
        r"\n\s*(?:Цена\s+иска|Госпошлин|При\s+определении|ИСКОВОЕ|ЗАЯВЛЕНИЕ|ПРОСИТ|"
        r"Истец|Кредитор|Представитель|Третьи?\s+лиц|Согласно|Публичное\s+акционерное|"
        r"Требовани)",
        rest, re.IGNORECASE,
    )
    if body:
        stops.append(body.start())
    end = min(stops) if stops else min(len(rest), 600)
    return rest[:end]



_SOFT_WRAP = (
    r"(?:[^\n]*[ \t]\n(?![ \t]*[А-ЯЁA-Z][^\n:]{1,30}:)){0,3}"
)

# «Место рождения» и обиходное «уроженец(ка)» — одна и та же метка.
_BIRTHPLACE_LABEL = r"(?:Место\s+рождения|Урожен(?:ец(?:\s*\(ка\))?|ка))"


_BIRTHPLACE_STOP_RE = re.compile(
    r"[,;]?\s*(?:СНИЛС|ИНН|ОГРНИП|ОГРН|КПП|Паспорт|Адрес|Дата\s+рождения|"
    r"Место\s+жительства|Место\s+регистрации|Тел)\b",
    re.IGNORECASE,
)


def _clean_birthplace(value: str) -> str:
    """Обрезает место рождения по первому реквизиту и снимает хвостовую пунктуацию."""
    place = re.sub(r"\s+", " ", value).strip()
    place = _BIRTHPLACE_STOP_RE.split(place, maxsplit=1)[0]
    return place.strip().rstrip(",;)").strip()



_PASSPORT_RE = re.compile(
    r"паспорт\w*(?:\s+данн\w+)?\s*:?\s*(?:серия\s*:?\s*)?"
    r"(?<!\d)(\d{2}\s?\d{2})\s*[.,;]?\s*(?:№|N|номер\s*:?)?\s*(\d{3}\s?\d{3})(?!\d)",
    re.IGNORECASE,
)


def find_passport(text: str):
    """Серия и номер паспорта из записи должника или None."""
    m = _PASSPORT_RE.search(text or "")
    if not m:
        return None
    return re.sub(r"\s", "", m.group(1)), re.sub(r"\s", "", m.group(2))



OTHER_PARTY_LABEL = (
    r"(?:финансов|временн|конкурсн|арбитражн)\w*\s+управляющ|"
    r"Кредитор|Заявител|Взыскател|Треть[еи]\s+лиц|Ответчик|"
    r"Наследн|Поручител|Со\s*-?\s*за[ёе]мщик|Представител|"
    r"\bдет(?:и|ей|ям|ьми)\b|\bсын\b|\bдоч(?:ь|ери)\b|\bсупруг"
)
OTHER_PARTY_LABEL_RE = re.compile(OTHER_PARTY_LABEL, re.IGNORECASE)


def _до_чужой_метки(block: str) -> str:
    """Часть записи ДО первой метки другого лица — для ЛИЧНЫХ полей должника.

    Запись бывает шире, чем кажется (плохой OCR рвёт границы шапки), и чужая
    дата рождения уезжает должнику. Саму запись не сужаем: из её хвоста
    берутся реквизиты.
    """
    return OTHER_PARTY_LABEL_RE.split(block, maxsplit=1)[0] if block else block


def _find_birthdate(block: str):
    """Ищет дату рождения в двух форматах и возвращает 'ДД.ММ.ГГГГ' или None.

    Поддерживает:
      - «Дата рождения: 01.01.1990», «д.р. 01.01.1990», «д/р: 01.01.1990», «др» (префикс);
      - «01.01.1990 г.р.», «01.01.1990 г/р», «01.01.1990 гр», «01.01.1990 года рождения»,
        «01.01.1990 года р.» (суффикс).
    Отсекает календарно невозможные даты.
    """
    # Префиксные формы: «Дата рождения», «д.р.», «д/р», «др».
    m = re.search(
        r"(?:Дата\s+рождения|\bд\s*[./]?\s*р\s*\.?)[:\s]*(\d{1,2})[.,](\d{1,2})[.,](\d{4})",
        block, re.IGNORECASE,
    )
    if not m:
        # Суффиксные формы: «… г.р.», «… г/р», «… гр», «… года рождения».
        # «года р.»: точка после «р» обязательна — иначе выражение цеплялось бы за
        # «… 2025 года районный суд» и подобные хвосты.
        m = re.search(
            r"(\d{1,2})[.,](\d{1,2})[.,](\d{4})\s*"
            r"(?:г\s*[./]?\s*р\s*\.?|года?\s+рождения|года?\s+р\s*\.)",
            block, re.IGNORECASE,
        )
    if not m:
        # Форма БЕЗ метки, перечислением внутри записи стороны:
        # «Кравцова Алина Викторовна, 08.05.1995, ИНН 616809024129».
        # Якорь двусторонний — ФИО слева и реквизит справа: одной голой даты
        # мало, в записи попадаются и договорные. Имя в (?-i:…), потому что
        # под IGNORECASE класс [А-ЯЁ] ловит и строчные.
        m = re.search(
            r"(?-i:" + _NAME_SEQ_RE + r")\s*,\s*"
            r"(\d{1,2})[.,](\d{1,2})[.,](\d{4})\s*,\s*(?:ИНН|СНИЛС)",
            block, re.IGNORECASE,
        )
    if not m:
        return None
    day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if 1 <= day <= 31 and 1 <= month <= 12 and 1900 <= year <= 2100:
        return f"{day:02d}.{month:02d}.{year}"
    return None


# ИНН РОВНО десять или двенадцать цифр подряд, без цифры следом.

# Класс [0-9\s]{10,12} глотал пробел и первую цифру почтового индекса со
# следующей строки: «ИНН 6162059094 344002, Ростовская область…» давало
# «61620590943». Двенадцать проверяем раньше десяти — у гражданина ИНН длиннее.
_INN_STRICT_RE = re.compile(r"ИНН[:\s\u2116]*(\d{12}|\d{10})(?!\d)", re.IGNORECASE)
# Запасной, терпимый к разрывам вёрстки («61 62 05 90 94»).
_INN_LOOSE_RE = re.compile(r"ИНН[:\s]*([0-9\s]{10,12})", re.IGNORECASE)


def _inn_candidates(text: str) -> list:
    """Кандидаты в ИНН из записи стороны: сначала строгие, потом терпимые."""
    строгие = _INN_STRICT_RE.findall(text or "")
    if строгие:
        return строгие
    цифры = [re.sub(r"\D", "", c) for c in _INN_LOOSE_RE.findall(text or "")]
    return [c for c in цифры if 10 <= len(c) <= 12]


def extract_debtor_details(text: str) -> dict:
    """Извлекает реквизиты должника-физлица из его блока: дата/место рождения, СНИЛС.

    Возвращает словарь только с найденными полями (ключи: birthDate, birthPlace, snils).
    Пустые значения не добавляются, чтобы не перетирать данные из других источников.
    """
    block = _debtor_block(text)
    if not block:
        return {}
    details = {}

    # Дата рождения — ЛИЧНОЕ поле должника, поэтому ищем только до метки
    # другого лица; остальные реквизиты по-прежнему по всей записи.
    bd = _find_birthdate(_до_чужой_метки(block))
    if bd:
        details["birthDate"] = bd

    m = re.search(_BIRTHPLACE_LABEL + r"[:\s]*(" + _SOFT_WRAP + r"[^\n]+)",
                  block, re.IGNORECASE)
    if m:
        place = _clean_birthplace(m.group(1))
        if place:
            details["birthPlace"] = place

    m = re.search(r"СНИЛС[:\s]*(\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2})", block, re.IGNORECASE)
    if m:
        details["snils"] = m.group(1).strip()

    pp = find_passport(block)
    if pp:
        details["passportSeries"], details["passportNumber"] = pp

    # ИНН должника — строго из его записи (иначе жадный поиск берёт ИНН банка-истца).
    inn_cands = _inn_candidates(block)
    if inn_cands:
        from requisites_validation import is_valid_inn
        details["inn"] = next((c for c in inn_cands if is_valid_inn(c)), inn_cands[0])

    # ОГРН/ОГРНИП должника — тоже строго из его записи.
    ogrn_m = re.search(r"ОГРНИП[:\s]*([0-9\s]{15})|ОГРН[:\s]*([0-9\s]{13})", block, re.IGNORECASE)
    if ogrn_m:
        ogrn_val = re.sub(r"\D", "", ogrn_m.group(1) or ogrn_m.group(2) or "")
        if len(ogrn_val) in (13, 15):
            details["ogrn"] = ogrn_val

    return details


def _full_respondents_block(text: str) -> str:
    """Весь блок ответчиков/должников (все со-ответчики) — до следующего раздела."""
    m = re.search(_HEADER_RE + r"\s*:", text, re.IGNORECASE)
    if not m:
        return ""
    rest = text[m.end():]
    stop = re.search(
        r"\n\s*(?:Цена\s+иска|Госпошлин|При\s+определении|ИСКОВОЕ|ЗАЯВЛЕНИЕ|ПРОСИТ|"
        # «Треть[иеё]\w* лиц» покрывает и «Третьи лица:», и «Третье лицо:» (иначе блок
        # ответчика заглатывал третьих лиц и брал их валидный ИНН).
        r"Истец|Кредитор|Представитель|Треть[иеё]\w*\s+лиц|Финансов\w+\s+управляющ|"
        r"Согласно|Публичное\s+акционерное|Требовани)",
        rest, re.IGNORECASE,
    )
    return rest[: stop.start()] if stop else rest[:2000]


# Маркер даты рождения сразу после строки-ФИО (= начало записи лица).
_BIRTH_MARKER_RE = re.compile(
    r"(?:Дата\s+рождения|\bд\s*[./]?\s*р\b|\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*(?:г\s*[./]?\s*р|года?\s+рождения))",
    re.IGNORECASE,
)

# Подписи СОБСТВЕННЫХ полей лица — второй признак начала записи.

# Дата рождения одна в этой роли не справляется: у должника её может не быть, и
# тогда запись не открывается — предыдущая карточка заглатывает его имя в свой
# адрес, своей карточки он лишается, а все следующие съезжают на одного.
# Замер на 10 должниках, у восьмого нет даты рождения: 9 карточек вместо 10 и
# перепутанные поля у четверых.

# Берём только те подписи, что принадлежат САМОМУ лицу. «Дата государственной
# регистрации», «Размер требований» и «Госпошлина» сюда не входят: это поля
# кредитора и дела, они открыли бы запись на пустом месте.
_PARTY_FIELD_KEYS = ("inn", "ogrn", "ogrnip", "snils", "passport",
                     "birthDate", "birthPlace", "address")


def _party_field_marker_re():
    """Regex подписи собственного поля лица. Строится из реестра меток один раз."""
    global _PARTY_FIELD_MARKER_RE
    if _PARTY_FIELD_MARKER_RE is None:
        from label_synonyms import FIELD_LABELS, labels_alternation
        labels = sorted(
            {lbl for key in _PARTY_FIELD_KEYS for lbl in FIELD_LABELS[key]},
            key=len, reverse=True,
        )
        _PARTY_FIELD_MARKER_RE = re.compile(
            r"^\s*(?:" + labels_alternation(labels) + r")\s*:", re.IGNORECASE)
    return _PARTY_FIELD_MARKER_RE


_PARTY_FIELD_MARKER_RE = None


def _strip_address_label(addr: str) -> str:
    """Срезает ведущую метку адреса («Адрес регистрации: …» «…»)."""
    return re.sub(
        r"^\s*(?:Адрес(?:\s+регистрации|\s+проживания|\s+места\s+жительства)?|"
        r"Место\s+(?:жительства|регистрации|нахождения)|"
        r"Зарегистрирован\w*(?:\s+по\s+адресу)?)\s*[:\-]?\s*",
        "", addr, flags=re.IGNORECASE,
    ).strip()


def _parse_debtor_record(rec_text: str):
    """Разбирает запись одного должника: name, birthDate, birthPlace, snils, inn, address."""
    lines = [l.strip() for l in rec_text.split("\n") if l.strip()]
    if not lines:
        return None
    rep_name = _represented_minor_name(lines[0])
    if rep_name:
        d = {"name": rep_name}
    elif _looks_like_fio(lines[0]):
        d = {"name": _normalize_fio(lines[0])}
    else:
        return None

    bd = _find_birthdate(rec_text)
    if bd:
        d["birthDate"] = bd

    m = re.search(r"Место\s+рождения[:\s]*([^\n]+)", rec_text, re.IGNORECASE)
    if m:
        place = m.group(1).strip().rstrip(",;")
        if place:
            d["birthPlace"] = place

    m = re.search(r"СНИЛС[:\s]*(\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2})", rec_text, re.IGNORECASE)
    if m:
        d["snils"] = m.group(1).strip()

    pp = find_passport(rec_text)
    if pp:
        d["passportSeries"], d["passportNumber"] = pp

    inn_cands = _inn_candidates(rec_text)
    if inn_cands:
        from requisites_validation import is_valid_inn
        d["inn"] = next((c for c in inn_cands if is_valid_inn(c)), inn_cands[0])

    # Адрес регистрации: строка-метка + возможное продолжение до конца записи.
    addr_m = re.search(
        r"(?:Адрес\s+регистрации|Адрес\s+проживания|Адрес\s+места\s+жительства|"
        r"Место\s+жительства|Адрес)[:\s]*([\s\S]+)$",
        rec_text, re.IGNORECASE,
    )
    if addr_m:
        addr = re.sub(r"\s*\n\s*", " ", addr_m.group(1)).strip()
        # Обрезаем хвост, если в адрес попали последующие метки (телефон/почта/реквизиты).
        addr = re.split(
            r"\s*(?:Контактн\w*\s+тел\w*\.?|Телефон|Тел\.?|E-?mail|Эл\.?\s*почт\w*|"
            # «Иной (известный) адрес проживания» — вторичный адрес, в основной не тянем.
            r"Ин[оы]\w*\s+(?:известн\w+\s+)?адрес|"
            r"СНИЛС|ИНН|ОГРН\w*|Паспорт|Дата\s+рождения)[:\s.]",
            addr, maxsplit=1, flags=re.IGNORECASE,
        )[0]
        addr = _strip_address_label(addr).strip().rstrip(",;")
        if addr and len(addr) >= 8:
            d["address"] = addr

    return d


def extract_debtors(text: str) -> list:
    """Извлекает список должников из блока «Ответчики:/Должник:».

    Запись лица начинается со строки-ФИО, за которой (в пределах двух непустых строк)
    идёт маркер даты рождения. Возвращает список словарей с реквизитами каждого
    должника. Для одиночного должника — список из одного элемента.
    """
    block = _full_respondents_block(text)
    if not block:
        return []
    lines = block.split("\n")

    # Индексы строк-ФИО, начинающих запись (за ФИО следует дата рождения).
    starts = []
    nonempty_after = []
    for i, line in enumerate(lines):
        s = line.strip()
        if not s or not (_looks_like_fio(s) or _represented_minor_name(s)):
            continue
        # Смотрим следующие до двух непустых строк на маркер даты рождения.
        window = []
        for j in range(i + 1, min(i + 4, len(lines))):
            t = lines[j].strip()
            if t:
                window.append(t)
            if len(window) >= 2:
                break
        if any(_BIRTH_MARKER_RE.search(w) or _party_field_marker_re().match(w)
               for w in window):
            starts.append(i)

    records = []
    if starts:
        for k, idx in enumerate(starts):
            end = starts[k + 1] if k + 1 < len(starts) else len(lines)
            records.append("\n".join(lines[idx:end]))
    else:
        # Фолбэк: одиночный должник без явной даты рождения (ИП/ЮЛ) —
        # первая строка-ФИО до конца блока.
        for i, line in enumerate(lines):
            if _looks_like_fio(line.strip()):
                records.append("\n".join(lines[i:]))
                break

    debtors = []
    for rec in records:
        parsed = _parse_debtor_record(rec)
        if parsed:
            debtors.append(parsed)
    return debtors


_ORG_PREFIX_RE = re.compile(
    r"^(?:ИП|ООО|АО|ПАО|ЗАО|ОАО|Общество|Публичное|"
    # Казённые/бюджетные учреждения (напр. ФГКУ «Росвоенипотека» — третье лицо
    # по военной ипотеке): «Федеральное государственное казенное учреждение …».
    r"ФГКУ|ФГБУ|ФГУП|ГКУ|МКУ|МБУ|Федеральн\w+|Государственн\w+|Учреждени\w+|Управлени\w+)\b",
    re.IGNORECASE,
)



_TP_LABEL_RE = re.compile(
    r"^[ \t]*(?:Треть[ияе]\w*|Заинтересованн\w+)\s+лиц\w*\s*:",
    re.IGNORECASE | re.MULTILINE,
)

# Конец блока третьих лиц. Кроме меток соседних блоков шапки сюда входят
# маркеры НАЧАЛА ТЕЛА заявления: без них блок дочитывал тело до первого
# управляющего, и должник из фразы «…Иванов И.И. признан банкротом» становился
# вторым третьим лицом (свежие-33/34).
_TP_BLOCK_END_RE = re.compile(
    r"\n\s*(?:Финансов\w+\s+управляющ|Временн\w+\s+управляющ|Конкурсн\w+\s+управляющ|"
    r"(?:По\s+)?Дел[оу]\s*№|ПРОШУ|ПРОСИТ|"
    r"Кредитор|Истец|Согласно|"
    # Тело искового: «Публичное акционерное общество "Сбербанк России"» (кавычки
    # прямые ИЛИ ёлочки), а также поля-бланка после блока третьих лиц.
    r"Публичное\s+акционерное\s+общество\s+[\"«]|Цена\s+иска|"
    r"Госпошлин|Государственн\w+\s+пошлин|При\s+определени|"
    # Заголовок и первые слова тела: «Требование о включении в реестр»,
    # «В производстве Арбитражного суда…», «Решением/Определением суда…».
    r"Требовани\w*\s+о\s+включени|В\s+производстве|(?:Решением|Определением)\s+Арбитражн|"
    r"ИСКОВОЕ|ЗАЯВЛЕНИЕ|$)",
    re.IGNORECASE,
)


def _third_parties_block(text: str) -> str:
    """Весь блок третьих лиц — до соседней метки шапки или начала тела."""
    m = _TP_LABEL_RE.search(text)
    if not m:
        return ""
    rest = text[m.end():]
    stop = _TP_BLOCK_END_RE.search(rest)
    return rest[: stop.start()] if stop else rest[:800]


# «Денисов А.В.» — форма записи стороны в нумерованном перечне заинтересованных
# лиц. Полного имени здесь нет, и _looks_like_fio такую строку не пропускает
# (в токене «А.В.» точки), поэтому проверку держим отдельно.
_FIO_INITIALS_RE = re.compile(
    r"^[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?\s+[А-ЯЁ]\.\s*[А-ЯЁ]\.?$"
)


def _is_party_start(line: str) -> bool:
    """Строка начинает запись третьего лица: ФИО физлица или организация (ИП/ООО/…)."""
    s = line.strip()
    if not s:
        return False
    return bool(_ORG_PREFIX_RE.match(s)) or _looks_like_fio(s) or bool(_FIO_INITIALS_RE.match(s))


# Реквизиты, напечатанные в скобках сразу после наименования: «ООО МФК
# «Быстроденьги» (Почтовый адрес: …, ОГРН: …, ИНН: …, КПП: …)». В карточку они
# уже разобраны отдельными полями, и в имени это проза.

# Условие на СОДЕРЖИМОЕ скобок обязательно: «Банк ВТБ (ПАО)» — часть настоящего
# наименования, и резать его нельзя.
_NAME_REQUISITE_TAIL_RE = re.compile(
    r"\s*\((?=[^)]{0,300}?(?:адрес|ИНН|ОГРН|КПП|СНИЛС|"
    r"дата\s+рождения|место\s+рождения|тел\w*[.:\s]))",
    re.IGNORECASE,
)


_BARE_INDEX_ADDR_RE = re.compile(r"((?<!\d)\d{6}(?!\d)\s*,?\s+[А-ЯЁа-яё][^\n]{8,200})")


def _clean_party_name(name: str) -> str:
    """Снимает с наименования хвост реквизитов в скобках и служебную пунктуацию."""
    m = _NAME_REQUISITE_TAIL_RE.search(name)
    if m:
        name = name[: m.start()]
    return name.strip().rstrip(",;")


def _parse_party_record(rec_text: str):
    """Разбирает запись третьего лица: name, birthDate, address, inn, snils."""
    lines = [l.strip() for l in rec_text.split("\n") if l.strip()]
    if not lines or not _is_party_start(lines[0]):
        return None
    name = _clean_party_name(lines[0])
    if not name:
        return None
    d = {"name": name}

    bd = _find_birthdate(rec_text)
    if bd:
        d["birthDate"] = bd

    m = re.search(r"СНИЛС[:\s]*(\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2})", rec_text, re.IGNORECASE)
    if m:
        d["snils"] = m.group(1).strip()

    # «ИНН 7704…» или совмещённая метка «ИНН/КПП 7704159488/771401001» (учреждения).
    inn_cands = [re.sub(r"\D", "", c) for c in re.findall(r"ИНН(?:\s*/\s*КПП)?[:\s]*([0-9\s]{10,12})", rec_text, re.IGNORECASE)]
    inn_cands = [c for c in inn_cands if 10 <= len(c) <= 12]
    if inn_cands:
        from requisites_validation import is_valid_inn
        d["inn"] = next((c for c in inn_cands if is_valid_inn(c)), inn_cands[0])

    ogrn_m = re.search(r"ОГРНИП[:\s]*([0-9\s]{15})|ОГРН[:\s]*([0-9\s]{13})", rec_text, re.IGNORECASE)
    if ogrn_m:
        ogrn_val = re.sub(r"\D", "", ogrn_m.group(1) or ogrn_m.group(2) or "")
        if len(ogrn_val) in (13, 15):
            d["ogrn"] = ogrn_val

    addr_m = re.search(
        r"(?:Адрес\s+регистрации|Адрес\s+проживания|Адрес\s+места\s+жительства|"
        r"Место\s+жительства|Адрес)[:\s]*([\s\S]+)$",
        rec_text, re.IGNORECASE,
    )
    if addr_m:
        addr = re.sub(r"\s*\n\s*", " ", addr_m.group(1)).strip()
        addr = re.split(
            r"\s*(?:Контактн\w*\s+тел\w*\.?|Телефон|Тел\.?|E-?mail|СНИЛС|ИНН|ОГРН\w*|Паспорт|Дата\s+рождения)[:\s.]",
            addr, maxsplit=1, flags=re.IGNORECASE,
        )[0]
        addr = _strip_address_label(addr).strip().rstrip(",;")
        if addr and len(addr) >= 8:
            d["address"] = addr

    if not d.get("address"):
        bare = _BARE_INDEX_ADDR_RE.search(rec_text)
        if bare:
            d["address"] = re.sub(r"\s+", " ", bare.group(1)).strip().rstrip(",;")

    return d


# Порядковый номер стороны в перечне: «1: ООО «Перспектива» … 2: ООО «ГК Каскад»».
# Такой номер — более надёжный разделитель записей, чем начало строки: в корпус-13
# двенадцатая сторона начинается ПОСЕРЕДИНЕ строки с адресом одиннадцатой
# («…, ул. Сосновая, д. 11/9 12: Родина Н.А.»).

# Заглядывание вперёд на заглавную букву или кавычку отсекает время («17:00») и
# номера пунктов внутри адреса; запрет цифры/точки слева — дробные номера домов.
_TP_ORDINAL_RE = re.compile(r"(?<![\d.,])(\d{1,2})\s*:\s*(?=[А-ЯЁ«\"])")


def _numbered_party_records(block: str) -> list:
    """Записи перечня, нарезанные по порядковым номерам. Пусто — перечня нет."""
    метки = list(_TP_ORDINAL_RE.finditer(block))
    # Один номер ни о чём не говорит: это может быть «1:» из адреса или времени.
    # Перечень начинается с единицы и идёт подряд — иначе это не перечень.
    if len(метки) < 2 or [int(m.group(1)) for m in метки] != list(range(1, len(метки) + 1)):
        return []
    записи = []
    for k, m in enumerate(метки):
        конец = метки[k + 1].start() if k + 1 < len(метки) else len(block)
        записи.append(block[m.end():конец])
    return записи


def extract_third_parties(text: str) -> list:
    """Извлекает список третьих лиц (физлица и организации) из блока «Третьи лица:».

    Запись начинается со строки-ФИО или организации (ИП/ООО/АО/ПАО/…) и идёт до
    следующей такой строки. Возвращает список словарей с реквизитами каждого лица.
    """
    block = _third_parties_block(text)
    if not block:
        return []
    out = []
    нумерованные = _numbered_party_records(block)
    if нумерованные:
        for rec in нумерованные:
            parsed = _parse_party_record(rec)
            if parsed:
                out.append(parsed)
        return out
    # Каждая метка «Третье лицо:» начинает новое лицо. При нормализации переносов
    # метка склеивается с наименованием на след. строке («Третье лицо: Управление…»),
    # из-за чего второе лицо не опознаётся как старт — поэтому режем блок ПО метке,
    # а внутри сегмента добираем несколько лиц под одной меткой «Третьи лица:».
    for seg in _TP_LABEL_RE.split(block):
        lines = seg.split("\n")
        starts = [i for i, l in enumerate(lines) if _is_party_start(l)]
        for k, idx in enumerate(starts):
            end = starts[k + 1] if k + 1 < len(starts) else len(lines)
            parsed = _parse_party_record("\n".join(lines[idx:end]))
            if parsed:
                out.append(parsed)
    return out

_HEIR_LABEL_RE = re.compile(
    r"^[ \t]*Наследник(?:и|а)?(?:\s+должника)?\s*:[ \t]*", re.IGNORECASE | re.MULTILINE
)
# Метки шапки, на которых запись наследника заканчивается (следующее поле бланка).
_HEIR_STOP_RE = re.compile(
    r"^[ \t]*(?:Должник|Заявител|Кредитор|Истец|Ответчик|Треть[ие]\s+лиц|Третье\s+лицо|"
    r"Нотариус|Государственн\w*\s+пошлин|Общий\s+размер|Сумма\s+требован|Дело\s*№|"
    r"Арбитражный\s+суд|ЗАЯВЛЕНИЕ|ПРОШУ|ПРОСИТ|Согласно|"
    # Управляющий бывает любым из четырёх: с одной формой граница не срабатывала.
    r"(?:Финансов|Временн|Конкурсн|Арбитражн)\w+\s+управляющ|"
    r"Поручител|Со\s*-?\s*за[ёе]мщик)",
    re.IGNORECASE | re.MULTILINE,
)

_HEIR_FIO_RE = re.compile(
    r"^\s*([А-ЯЁ][А-ЯЁа-яё]+(?:-[А-ЯЁ][А-ЯЁа-яё]+)?(?:\s+[А-ЯЁ][А-ЯЁа-яё]+){1,2})\b"
)


def _heir_block(text: str, start: int) -> str:
    """Запись наследника: от метки до следующей метки шапки (или 400 символов)."""
    rest = text[start:]
    stop = _HEIR_STOP_RE.search(rest)
    return rest[: stop.start()] if stop else rest[:400]


def _parse_heir_record(rec_text: str):
    """Разбирает запись наследника: name + address. Возвращает None, если ФИО не распознано."""
    rec = re.sub(r"\s*\n\s*", " ", rec_text).strip()
    m = _HEIR_FIO_RE.match(rec)
    if not m:
        return None
    name = _normalize_fio(m.group(1))
    if not is_person_name(name):
        return None
    d = {"name": name}

    addr = rec[m.end():].strip().lstrip(",;–—-").strip()
    addr = _strip_address_label(addr).strip()
    # Хвост прозы/следующего поля отрезаем по тем же меткам, что и у третьих лиц.
    addr = re.split(
        r"\s*(?:Контактн\w*\s+тел\w*\.?|Телефон|Тел\.?|E-?mail|СНИЛС|ИНН|ОГРН\w*|Паспорт|"
        r"Дата\s+рождения|Государственн\w*\s+пошлин|Общий\s+размер)[:\s.]",
        addr, maxsplit=1, flags=re.IGNORECASE,
    )[0]
    addr = addr.strip().rstrip(",;")
    if addr and len(addr) >= 8:
        d["address"] = addr
    return d


def extract_heirs(text: str) -> list:
    """Извлекает наследников умершего должника из шапки заявления.

    Наследников может быть несколько — каждый под своей меткой «Наследник:».
    Возвращает список словарей {name, address?}; пустой список — валидный
    результат (в заявлении наследник может быть не назван).
    """
    if not text:
        return []
    out = []
    seen = set()
    for m in _HEIR_LABEL_RE.finditer(text):
        parsed = _parse_heir_record(_heir_block(text, m.end()))
        if not parsed:
            continue
        key = parsed["name"].casefold()
        if key in seen:  # одно и то же лицо в шапке и в приложении к заявлению
            continue
        seen.add(key)
        out.append(parsed)
    return out


def extract_third_party_details(text: str) -> dict:
    """Извлекает реквизиты ПЕРВОГО третьего лица: ИНН, дата рождения, СНИЛС.

    Возвращает словарь с ключами thirdPartyInn / thirdPartyBirthDate / thirdPartySnils
    (только найденные). Скоуп — запись первого третьего лица, до следующего лица
    или блока «Финансовый управляющий».
    """
    m = _TP_LABEL_RE.search(text)
    if not m:
        return {}
    rest = text[m.end():]
    stop = re.search(
        r"\n\s*(?:ООО|АО|ПАО|ЗАО|ОАО|Финансов\w+\s+управляющ|Временн\w+\s+управляющ|Конкурсн\w+\s+управляющ|"
        r"Кредитор|Истец|ПРОСИТ|ЗАЯВЛЕНИЕ|Согласно)",
        rest, re.IGNORECASE,
    )
    block = rest[: stop.start()] if stop else rest[:400]

    details = {}
    inn_candidates = [re.sub(r"\D", "", c) for c in re.findall(r"ИНН[:\s]*([0-9\s]{10,12})", block, re.IGNORECASE)]
    inn_candidates = [c for c in inn_candidates if 10 <= len(c) <= 12]
    if inn_candidates:
        from requisites_validation import is_valid_inn
        details["thirdPartyInn"] = next((c for c in inn_candidates if is_valid_inn(c)), inn_candidates[0])

    bd = _find_birthdate(block)
    if bd:
        details["thirdPartyBirthDate"] = bd

    sm = re.search(r"СНИЛС[:\s]*(\d{3}[-\s]?\d{3}[-\s]?\d{3}[-\s]?\d{2})", block, re.IGNORECASE)
    if sm:
        details["thirdPartySnils"] = sm.group(1).strip()

    return details



_NATASHA: Optional[Tuple[Any, Any]] = None  # кэш кортежа (segmenter, ner_tagger)
_NATASHA_LOAD_FAILED = False  # чтобы не повторять неудачную загрузку


def _ensure_natasha() -> Optional[Tuple[Any, Any]]:
    global _NATASHA, _NATASHA_LOAD_FAILED
    if _NATASHA is not None or _NATASHA_LOAD_FAILED:
        return _NATASHA
    try:
        from natasha import NewsEmbedding, NewsNERTagger, Segmenter
        _NATASHA = (Segmenter(), NewsNERTagger(NewsEmbedding()))
    except Exception as exc:  # пакет/модель недоступны — работаем без NER
        logger.warning(f"Natasha недоступна, ФИО только по regex: {exc}")
        _NATASHA_LOAD_FAILED = True
    return _NATASHA


def _natasha_person(window: str):
    """Возвращает первое лицо (PER) из окна текста через Natasha или None."""
    nat = _ensure_natasha()
    if not nat:
        return None
    try:
        from natasha import Doc
        segmenter, ner_tagger = nat
        doc = Doc(window)
        doc.segment(segmenter)
        doc.tag_ner(ner_tagger)
        for span in doc.spans or []:
            if span.type == "PER" and _looks_like_fio(span.text):
                return _normalize_fio(span.text)
    except Exception as exc:
        logger.warning(f"Сбой Natasha NER: {exc}")
    return None


def natasha_person_spans(window: str) -> list:
    """Все PER-спаны окна как (нормализованное_ФИО, позиция_начала).

    В отличие от `_natasha_person` (первое лицо), отдаёт все лица с позициями —
    нужно для ролевого скоринга кандидатов по близости к якорю «Должник/Ответчик»
    (второй независимый экстрактор в `semantic_classifier.classify_debtor_name`).
    Пустой список при недоступной Natasha (graceful).
    """
    nat = _ensure_natasha()
    if not nat:
        return []
    try:
        from natasha import Doc
        segmenter, ner_tagger = nat
        doc = Doc(window)
        doc.segment(segmenter)
        doc.tag_ner(ner_tagger)
        out = []
        for span in doc.spans or []:
            if span.type == "PER" and _looks_like_fio(span.text):
                out.append((_normalize_fio(span.text), span.start))
        return out
    except Exception as exc:
        logger.warning(f"Сбой Natasha NER (spans): {exc}")
        return []
