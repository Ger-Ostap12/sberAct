"""Грамматика текстовых полей и итоговый проход контракта.

`field_contract` проверяет суммы, реквизиты и адреса. Здесь остальное: ФИО, даты,
номера, проценты, чужая подпись внутри значения, края адреса, сверка имени
с исходным текстом. Проход последний, поэтому видит итоговые значения.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from field_contract import (
    ADDRESS,
    COURT,
    FIELD_TYPES,
    LOW,
    ORG,
    PLACEHOLDER_REASON,
    Issue,
    is_placeholder,
)
from label_synonyms import (
    CREDITOR_HEADER_LABELS,
    DEBTOR_HEADER_LABELS,
    FIELD_LABELS,
    HEIR_HEADER_LABELS,
    MANAGER_HEADER_LABELS,
    THIRD_PARTY_HEADER_LABELS,
    labels_alternation,
)

PERSON = "person"
PARTY = "party"
DATE = "date"
CONTRACT_NUMBER = "contract_number"
CASE_NUMBER = "case_number"
PLACE = "place"
PASSPORT_SERIES = "passport_series"
PASSPORT_NUMBER = "passport_number"
PERCENT = "percent"

TEXT_FIELD_TYPES: Dict[str, str] = {
    "managerName": PERSON,
    "representativeName": PERSON,
    "spouseName": PERSON,
    "mortgageDebtorName": PERSON,
    "mortgageRepresentative22": PERSON,
    # Должник и третье лицо бывают и гражданином, и организацией, и списком.
    "debtorName": PARTY,
    "applicantName": PARTY,
    "thirdPartyName": PARTY,
    "birthPlace": PLACE,
    "mortgageCourtName002": COURT,
    "priorCourtName": COURT,
    "contractNumber": CONTRACT_NUMBER,
    "caseNumber": CASE_NUMBER,
    "priorCaseNumber": CASE_NUMBER,
    "passportSeries": PASSPORT_SERIES,
    "passportNumber": PASSPORT_NUMBER,
    "creditInterestRate": PERCENT,
    "creditPenaltyRate": PERCENT,
    "mortgageInterestRate113": PERCENT,
    "mortgagePenaltyRate114": PERCENT,
}
for _name in (
    "contractDate", "birthDate", "courtDecisionDate", "messageDate", "applicationDate",
    "registrationDate", "debtSnapshotDate", "debtSnapshotDate88", "efirsbPublicationDate",
    "kommersantDate", "priorDecisionDate", "marriageDate", "deathDate", "spouseBirthDate",
    "mortgagePeriodStart120", "mortgagePeriodEnd121", "ppDepositDate80",
):
    TEXT_FIELD_TYPES[_name] = DATE

_NUMBERED_TYPES = (
    (re.compile(r"^childName_\d+$"), PERSON),
    (re.compile(r"^childBirthDate_\d+$"), DATE),
    (re.compile(r"^childCertificateDate_\d+$"), DATE),
)

# Типы, в значении которых не может стоять подпись другого поля.
_LABEL_FREE_TYPES = (PERSON, PARTY, PLACE, ORG, COURT)
_NAME_TYPES = (PERSON, PARTY)


def field_type(field: str) -> Optional[str]:
    """Тип поля: сначала грамматика текста, затем общий контракт."""
    if field in TEXT_FIELD_TYPES:
        return TEXT_FIELD_TYPES[field]
    for pattern, ftype in _NUMBERED_TYPES:
        if pattern.match(field):
            return ftype
    return FIELD_TYPES.get(field)


_NAME_PARTICLES = ("оглы", "оглу", "кызы", "гызы", "улы", "уулу", "кизи", "угли", "заде")
_PARTICLE_ALT = "|".join(_NAME_PARTICLES)
_NAME_WORD_RE = re.compile(r"^[А-ЯЁA-Z][А-Яа-яЁёA-Za-z'’-]*$")
# Инициалы пишут и отдельно, и слитно с фамилией, и без последней точки.
_INITIALS_RE = re.compile(r"^[А-ЯЁ]\.(?:[А-ЯЁ]\.?)?$")
_GLUED_INITIALS_RE = re.compile(
    r"^(?:[А-ЯЁ]\.[А-ЯЁ]\.[А-ЯЁ][а-яё-]+|[А-ЯЁ][а-яё-]+[А-ЯЁ]\.[А-ЯЁ]\.?)$")
_PARENTHESES_RE = re.compile(r"\([^()]*\)")
_DATE_RE = re.compile(r"^(\d{2})\.(\d{2})\.(\d{4})$")
_CASE_RE = re.compile(
    r"^(?:[АA]\d{1,2}-\d+/\d{2,4}|\d{1,2}[А-Яа-я]{0,2}(?:-\d+){1,2}/\d{2,4}|[А-Яа-я]{1,2}-\d+/\d{2,4})$")
_PERCENT_RE = re.compile(r"^\d{1,3}(?:[.,]\d{1,4})?$")


def _parts(value: str) -> List[str]:
    return [p.strip() for p in value.split(",") if p.strip()]


# Дата с любым разделителем и без ведущих нулей: «12/07/2014», «1.7.2014».
# Запятая разделителем не берётся: по ней делится список дат.
_DATE_ANY_RE = re.compile(r"(?<![\d.])(\d{1,2})[ \t]*[./‐-][ \t]*(\d{1,2})"
                          r"[ \t]*[./‐-][ \t]*(\d{4})(?![\d.])")


def canonical_date(value: str) -> str:
    """Дата приводится к ДД.ММ.ГГГГ. Остальной текст значения не меняется."""
    return _DATE_ANY_RE.sub(
        lambda m: f"{int(m.group(1)):02d}.{int(m.group(2)):02d}.{m.group(3)}",
        str(value or ""))


def _is_person(value: str) -> bool:
    words = _PARENTHESES_RE.sub(" ", value).split()
    if len(words) == 1:
        return bool(_GLUED_INITIALS_RE.match(words[0]))
    if not 2 <= len(words) <= 5:
        return False
    return all(
        _NAME_WORD_RE.match(w) or _INITIALS_RE.match(w) or w.lower() in _NAME_PARTICLES
        for w in words
    )


def check_text_value(field: str, value: Any) -> Optional[str]:
    """Претензия к значению текстового поля или None. Чистая функция."""
    ftype = field_type(field)
    text = str(value or "").strip()
    if not ftype or not text:
        return None

    if ftype == PERSON:
        if not all(_is_person(p) for p in _parts(text)):
            return "значение не похоже на ФИО"
        return None

    if ftype == DATE:
        for part in _parts(text) or [text]:
            m = _DATE_RE.match(part)
            if not m:
                return "дата записана не в виде ДД.ММ.ГГГГ"
            try:
                date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
            except ValueError:
                return "такой даты нет в календаре"
        return None

    if ftype == CASE_NUMBER:
        if not all(_CASE_RE.match(p) for p in _parts(text)):
            return "значение не похоже на номер дела"
        return None

    if ftype in (PASSPORT_SERIES, PASSPORT_NUMBER):
        digits = 4 if ftype == PASSPORT_SERIES else 6
        if not all(re.fullmatch(rf"\d{{{digits}}}", p.replace(" ", "")) for p in _parts(text)):
            what = "серия" if ftype == PASSPORT_SERIES else "номер"
            return f"{what} паспорта — это {digits} цифр"
        return None

    if ftype == PERCENT:
        if not _PERCENT_RE.match(text) or float(text.replace(",", ".")) > 100:
            return "значение не похоже на процентную ставку"
        return None

    return None


_EXTRA_FIELD_LABELS = (
    "Адрес для корреспонденции", "Почтовый адрес", "Электронная почта", "Эл. почта",
    "E-mail", "Email", "Телефон", "Тел.", "Тел", "ИНН/КПП", "Паспорт серия",
)
_FIELD_LABEL_LIST = sorted(
    {lbl for variants in FIELD_LABELS.values() for lbl in variants} | set(_EXTRA_FIELD_LABELS),
    key=len, reverse=True,
)
_HEADER_LABEL_LIST = sorted(
    {*DEBTOR_HEADER_LABELS, *CREDITOR_HEADER_LABELS, *THIRD_PARTY_HEADER_LABELS,
     *MANAGER_HEADER_LABELS, *HEIR_HEADER_LABELS},
    key=len, reverse=True,
)
# Подпись поля узнаём по тому, что за ней: двоеточие, знак номера, цифра или конец.
# Иначе «Адрес» в названии организации срезал бы само название.
_FIELD_LABEL_RE = re.compile(
    rf"(?<![\w«\"])(?:{labels_alternation(_FIELD_LABEL_LIST)})(?=\s*(?::|№|\d|$))", re.IGNORECASE)
# Заголовок блока — только с двоеточием: «Кредитор» бывает и обычным словом.
_HEADER_LABEL_RE = re.compile(
    rf"(?<![\w«\"])(?:{labels_alternation(_HEADER_LABEL_LIST)})\s*:", re.IGNORECASE)
_CUT_TRAILING = " \t\r\n,;:(-–—«\""
FOREIGN_LABEL_CUT_REASON = "значение обрезано по подписи другого поля"


def cut_foreign_label(value: str) -> Tuple[str, Optional[str]]:
    """Отрезает значение по первой подписи другого поля. Чистая функция.

    Подпись внутри значения означает, что граница блока определена неверно и
    в поле попало начало следующего.
    """
    hits = [m for m in (_FIELD_LABEL_RE.search(value), _HEADER_LABEL_RE.search(value)) if m]
    hits = [m for m in hits if value[: m.start()].strip(_CUT_TRAILING)]
    if not hits:
        return value, None
    first = min(hits, key=lambda m: m.start())
    return value[: first.start()].rstrip(_CUT_TRAILING), first.group(0).strip(" :")


_ADDR_PREFIX_RE = re.compile(r"^([А-Яа-яЁё][А-Яа-яЁё\s]{2,45}?)\s*:\s*(?=\S)")
_ADDR_PREFIX_STEMS = re.compile(
    r"адрес|нахожд|жительств|регистрац|юридическ|фактическ|почтов|корреспонденц|проживан|пребыван",
    re.IGNORECASE,
)
# ОПФ с названием в кавычках посреди адреса — начало записи следующей организации.
_ADDR_ORG_TAIL_RE = re.compile(
    r"[,\s]\s*(?<![А-Яа-яЁё])(?:ООО|ОАО|ПАО|НАО|ЗАО|АО|ИП)[А-ЯЁ]{0,5}\s*[\"«].*$", re.DOTALL)
_ADDR_REQUISITE_RE = re.compile(r"\b(?:ИНН|ОГРНИП|ОГРН|СНИЛС|КПП)\b", re.IGNORECASE)
_ADDR_HYPHEN_GAP_RE = re.compile(r"(?<=\w)-\s+(?=[\dA-ZА-ЯЁ])")
_LATIN_CODE_RE = re.compile(r"^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,}$")
_ORG_SHORT_TAIL_RE = re.compile(
    r"\s*\((?:(?:сокращ\w*|далее)\b[^()]*|(?:ООО|ОАО|ПАО|НАО|ЗАО|АО)\s*[\"«][^()]*)\)\s*$",
    re.IGNORECASE,
)
# Роль стороны в скобках — пометка документа, а не часть имени: «АО «Концерн»
# (заемщик)». Закрывающая кавычка после неё остаётся, её добавил баланс кавычек.
_PARTY_ROLE_TAIL_RE = re.compile(
    r"\s*\((?:заёмщик|заемщик|должник|кредитор|поручитель|залогодател|"
    r"ответчик|истец|взыскател|заявител)\w*\)(?=[\s»\"]*$)",
    re.IGNORECASE,
)


def _cut_unbalanced_bracket(value: str) -> str:
    """Закрывающая скобка без открывающей — конец чужой вставки, а не часть адреса."""
    depth = 0
    for i, ch in enumerate(value):
        if ch == "(":
            depth += 1
        elif ch == ")":
            if depth == 0:
                return value[:i]
            depth -= 1
    return value


def _drop_trailing_codes(value: str) -> str:
    """Снимает с конца адреса трек-номер отправления и длинные цифровые коды."""
    tokens = value.split()
    code_dropped = False
    while len(tokens) > 2:
        last = tokens[-1].strip(",;")
        if _LATIN_CODE_RE.match(last):
            tokens.pop()
            code_dropped = True
        elif code_dropped and re.fullmatch(r"\d{4}", last):
            # Трек-номер пишут парой «9621 AUEJ0C»: цифровая часть без кода не снимается.
            tokens.pop()
            code_dropped = False
        elif re.fullmatch(r"\d{7,}", last):
            tokens.pop()
        else:
            break
    return " ".join(tokens)


def clean_address_edges(value: str) -> str:
    """Убирает с краёв адреса то, что адресом не является. Чистая функция."""
    text = str(value or "").strip()
    prefix = _ADDR_PREFIX_RE.match(text)
    if prefix and _ADDR_PREFIX_STEMS.search(prefix.group(1)) and not re.search(r"\d", prefix.group(1)):
        text = text[prefix.end():]
    text = _ADDR_REQUISITE_RE.split(text, maxsplit=1)[0]
    text = _cut_unbalanced_bracket(text)
    text = _ADDR_ORG_TAIL_RE.sub("", text)
    text = _drop_trailing_codes(text)
    text = _ADDR_HYPHEN_GAP_RE.sub("-", text)
    return text.strip().rstrip(" ,;-")


def clean_org_short_tail(value: str) -> str:
    """«АО «Банк» (АО "Банк")» и «… (сокращено ООО «Х»)» — без дубля в скобках."""
    text = _ORG_SHORT_TAIL_RE.sub("", str(value or "")).strip()
    return _PARTY_ROLE_TAIL_RE.sub("", text).strip()


_PATRONYMIC_RE = re.compile(r"^[А-ЯЁ][А-Яа-яЁё]+(?:вич|вна|ична|ьич|инична)$", re.IGNORECASE)


def _following_words(value: str, text: str) -> List[str]:
    """Слова, стоящие в тексте сразу после каждого вхождения значения."""
    pattern = r"(?<![А-Яа-яЁё])" + r"\s+".join(re.escape(w) for w in value.split()) + r"[ \t]+([А-Яа-яЁё-]+)"
    return [m.group(1) for m in re.finditer(pattern, text, re.IGNORECASE)]


def extend_name_by_source(value: str, text: str) -> str:
    """Дописывает частицу отчества («оглы», «кызы»), если она стоит в тексте следом."""
    name = str(value or "").strip()
    if not name or not text or name.split()[-1].lower() in _NAME_PARTICLES:
        return name
    if len(name.split()) < 3 or "," in name:
        return name
    for word in _following_words(name, text):
        if word.lower() in _NAME_PARTICLES:
            return f"{name} {word.upper() if name.isupper() else word.lower()}"
    return name


def truncation_hint(value: str, text: str) -> Optional[str]:
    """Слово, которым имя продолжается в документе, если имя похоже на обрезанное."""
    name = str(value or "").strip()
    if not text or len(name.split()) != 2 or "." in name or "," in name:
        return None
    for word in _following_words(name, text):
        if _PATRONYMIC_RE.match(word):
            return word
    return None


_CARD_ARRAYS = ("debtors", "thirdParties", "heirs", "creditors")
_SYNTHETIC_NUMBER_RE = re.compile(r"^Договор_\d+$", re.IGNORECASE)
_NAME_REFRESH_FIELDS = ("debtorName", "applicantName")


def add_issue(result: Dict[str, Any], issue: Issue) -> None:
    """Претензия попадает в `fieldIssues` и в `fieldQuality` один раз."""
    issues = result.setdefault("fieldIssues", [])
    if any(i.get("field") == issue.field and i.get("reason") == issue.reason
           for i in issues if isinstance(i, dict)):
        return
    issues.append(issue.as_dict())
    quality = result.get("fieldQuality")
    if isinstance(quality, dict):
        entry = quality.setdefault(issue.field, {"level": LOW, "reasons": []})
        entry["level"] = LOW
        entry.setdefault("reasons", []).append(issue.reason)
        entry["cleared"] = issue.cleared


def _finalize_value(field: str, ftype: Optional[str], value: str, text: str,
                    result: Dict[str, Any]) -> str:
    """Чистит одно значение по его типу и записывает претензии. Возвращает итог."""
    original = value
    if ftype == DATE:
        value = canonical_date(value)
    if ftype == ADDRESS:
        value = clean_address_edges(value)
    if ftype in (ORG, PARTY):
        value = clean_org_short_tail(value)
    if ftype in _LABEL_FREE_TYPES:
        cut, label = cut_foreign_label(value)
        if label:
            add_issue(result, Issue(field, f"{FOREIGN_LABEL_CUT_REASON} («{label}»)",
                                     original, cleared=not cut))
            value = cut
    if ftype in _NAME_TYPES and value:
        value = extend_name_by_source(value, text)
        hint = truncation_hint(value, text)
        if hint:
            add_issue(result, Issue(
                field, f"возможно, имя обрезано: в документе далее «{hint}»", value, cleared=False))
    return value


_CASE_FORM_FIELDS = (
    "applicantNameGenitive", "applicantNameDative",
    "applicantNameInstrumental", "applicantNameAccusative",
    "legalShortName", "mortgageDebtorNameDative",
)


def _finalize_case_forms(fields: Dict[str, Any]) -> None:
    """Падежные формы названия чистятся так же, как само название.

    Для организации падежи считает org_case_form, а не пересчёт по ФИО, поэтому
    роль стороны в скобках оставалась только в них: «АО «Концерн» (заемщик)».
    """
    for field in _CASE_FORM_FIELDS:
        value = fields.get(field)
        if isinstance(value, str) and value.strip():
            fields[field] = clean_org_short_tail(value)


def _finalize_contract_numbers(fields: Dict[str, Any], result: Dict[str, Any]) -> None:
    """В списке номеров договоров остаются только значения с цифрой."""
    raw = fields.get("contractNumber")
    if not isinstance(raw, str) or not raw.strip():
        return
    parts = _parts(raw)
    kept = [p for p in parts if re.search(r"\d", p)]
    if len(kept) == len(parts):
        return
    words = ", ".join(p for p in parts if p not in kept)
    add_issue(result, Issue("contractNumber", f"из номера договора убраны слова: {words}",
                             raw, cleared=not kept))
    if kept:
        fields["contractNumber"] = ", ".join(kept)
    else:
        fields.pop("contractNumber", None)


def _align_contract_lists(fields: Dict[str, Any], result: Dict[str, Any]) -> None:
    """Плоские списки номеров и дат договоров — парами, в порядке карточек.

    Списки собирались независимо и с дедупликацией по значению, поэтому у двух
    договоров с одной датой номер нельзя было сопоставить с датой.
    """
    cards = [c for c in (result.get("obligations") or []) if isinstance(c, dict)]
    if len(cards) < 2:
        return
    pairs: List[Tuple[str, str]] = []
    for card in cards:
        number = str(card.get("contractNumber") or "").strip()
        when = str(card.get("contractDate") or "").strip()
        if not number or not re.search(r"\d", number) or not _DATE_RE.match(when):
            return
        if (number, when) not in pairs:
            pairs.append((number, when))
    numbers, dates = [p[0] for p in pairs], [p[1] for p in pairs]
    if (_parts(str(fields.get("contractNumber") or "")) == numbers
            and _parts(str(fields.get("contractDate") or "")) == dates):
        return
    fields["contractNumber"] = ", ".join(numbers)
    fields["contractDate"] = ", ".join(dates)


def _finalize_obligations(result: Dict[str, Any]) -> None:
    """Заполнители и слова в карточке договора не должны доехать до акта."""
    for i, card in enumerate(result.get("obligations") or []):
        if not isinstance(card, dict):
            continue
        when = card.get("contractDate")
        if isinstance(when, str) and is_placeholder(when):
            add_issue(result, Issue(f"obligations[{i}].contractDate", PLACEHOLDER_REASON, when))
            card["contractDate"] = ""
        number = card.get("contractNumber")
        if not isinstance(number, str) or not number.strip():
            continue
        if _SYNTHETIC_NUMBER_RE.match(number.strip()):
            add_issue(result, Issue(
                f"obligations[{i}].contractNumber",
                "номер договора в документе не найден", number))
            card["contractNumber"] = ""
        elif not re.search(r"\d", number):
            add_issue(result, Issue(
                f"obligations[{i}].contractNumber",
                "в номере договора нет ни одной цифры", number))
            card["contractNumber"] = ""


def finalize_result(result: Dict[str, Any], text: str = "") -> List[str]:
    """Итоговый проход контракта по результату разбора. Правит `result` на месте.

    Идемпотентен: повторный вызов ничего не меняет. Возвращает имена полей
    должника, значение которых изменилось, — по ним пересчитываются падежи.
    """
    fields = result.get("fields")
    if not isinstance(fields, dict):
        return []
    changed: List[str] = []

    for field in list(fields.keys()):
        value = fields.get(field)
        ftype = field_type(field)
        if not isinstance(value, str) or not value.strip() or not ftype:
            continue
        new = _finalize_value(field, ftype, value, text, result)
        if new != value:
            if new:
                fields[field] = new
            else:
                fields.pop(field, None)
            if field in _NAME_REFRESH_FIELDS:
                changed.append(field)
        if new:
            reason = check_text_value(field, new)
            if reason:
                add_issue(result, Issue(field, reason, new, cleared=False))

    _finalize_case_forms(fields)
    _finalize_contract_numbers(fields, result)
    _finalize_obligations(result)
    _align_contract_lists(fields, result)

    for array in _CARD_ARRAYS:
        for i, card in enumerate(result.get(array) or []):
            if not isinstance(card, dict):
                continue
            for key, ftype in (("name", PARTY), ("address", ADDRESS)):
                value = card.get(key)
                if isinstance(value, str) and value.strip():
                    card[key] = _finalize_value(f"{array}[{i}].{key}", ftype, value, text, result)
    return changed
