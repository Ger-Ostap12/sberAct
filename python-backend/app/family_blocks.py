"""Семейные блоки самобанкротных актов: супруг(а), дети, орган опеки."""

import re
from typing import Any, Dict, List

from docx.oxml.ns import qn
from family_members import MAX_CHILDREN

# Маркеры-ворота мотивировочной части: в шаблоне лежат все четыре формулировки,
# в акт попадает одна — по тому, есть ли супруг(а) и дети.
NO_FAMILY = "1506"
SPOUSE_ONLY = "1507"
CHILDREN_ONLY = "1508"
SPOUSE_AND_CHILDREN = "1509"
FAMILY_CONDITIONS = (NO_FAMILY, SPOUSE_ONLY, CHILDREN_ONLY, SPOUSE_AND_CHILDREN)

SPOUSE_NAME = "1500"
SPOUSE_BIRTH = "1501"
CHILD_NAME = "1510"
# Абзац о регистрации брака живёт, пока есть хоть один из его реквизитов.
MARRIAGE_RECORD = (("1503", "marriageDate"), ("1504", "marriageCertificate"),
                   ("1505", "marriageAuthority"))
GUARDIANSHIP = ("1520", "1521")
VEHICLE = "1530"

# «… в отношении должника - [2.1] (…) и супруги должника – [1500] ([1501] года
# рождения) сведения …»: при отсутствии супруги уходит только эта вставка.
_SPOUSE_IN_REQUEST = re.compile(
    rf"\s*и\s+супруг[иа]\s+должника\s*[-–—]?\s*\[{SPOUSE_NAME}\]"
    rf"(?:\s*\(\s*\[{SPOUSE_BIRTH}\][^)]*\))?",
    re.IGNORECASE,
)


# Женская фамилия в творительном. Словарь pymorphy знает не всякую фамилию
# («Каплунова» остаётся без изменений), поэтому окончание дописываем правилом.
_FEMALE_SURNAME_ABLT = (("ова", "овой"), ("ева", "евой"), ("ёва", "ёвой"),
                        ("ина", "иной"), ("ына", "ыной"), ("ая", "ой"), ("яя", "ей"))


def _has(value: Any) -> bool:
    return bool(str(value or "").strip())


def _spouse_instrumental(name: str, generator) -> str:
    """ФИО супруга(и) в творительном: «состоит в браке с <кем>»."""
    declined = generator._decline_person_name(name, "ablt")
    tokens, source = declined.split(), name.split()
    if not tokens or not source or tokens[0] != source[0]:
        return declined
    for ending, instrumental in _FEMALE_SURNAME_ABLT:
        if tokens[0].lower().endswith(ending):
            tokens[0] = tokens[0][: -len(ending)] + instrumental
            break
    return " ".join(tokens)


def _remove_paragraph(par) -> None:
    """Убирает абзац целиком; в ячейке Word требует оставить хотя бы один."""
    element = par._element
    parent = element.getparent()
    if parent is None:
        return
    if len(parent.findall(qn("w:p"))) > 1:
        parent.remove(element)
    else:
        for child in list(element):
            if child.tag != qn("w:pPr"):
                element.remove(child)


def _condition_marker(has_spouse: bool, has_children: bool) -> str:
    if has_spouse and has_children:
        return SPOUSE_AND_CHILDREN
    if has_spouse:
        return SPOUSE_ONLY
    if has_children:
        return CHILDREN_ONLY
    return NO_FAMILY


def child_slots(data: Dict[str, Any]) -> List[int]:
    """Номера заполненных слотов детей (1..5) по полям childName_{n}."""
    return [n for n in range(1, MAX_CHILDREN + 1) if _has(data.get(f"childName_{n}"))]


def apply_family_blocks(doc, data: Dict[str, Any], generator) -> None:
    """Оставляет в акте только те семейные абзацы, которым есть данные.

    Правила ворот: абзац с [1500] живёт при супруге, со слотом [1510.n] — при
    n-м ребёнке, с маркерами органа опеки — при наличии детей. Абзац запроса в
    Госавтоинспекцию остаётся всегда, из него уходит лишь вставка о супруге.
    """
    # В генерацию данные приходят и плоскими, и вложенными в fields —
    # ворота смотрят на оба уровня, иначе на реальном заявлении семья теряется.
    values = {**(data.get("fields") or {}), **data}
    has_spouse = _has(values.get("spouseName"))
    if has_spouse and not _has(values.get("spouseNameInstrumental")):
        # «состоит в браке с <кем>» — творительный; на форме ФИО именительное.
        instrumental = _spouse_instrumental(str(values["spouseName"]).strip(), generator)
        data["spouseNameInstrumental"] = instrumental
        if isinstance(data.get("fields"), dict):
            data["fields"]["spouseNameInstrumental"] = instrumental
    slots = child_slots(values)
    has_children = bool(slots)
    keep = _condition_marker(has_spouse, has_children)

    for par in list(generator._iter_all_paragraphs(doc)):
        text = generator._paragraph_text(par)
        if not text.strip():
            continue

        # Вставка о супруге в запросе Госавтоинспекции — до ворот по [1500],
        # иначе весь абзац запроса уехал бы вместе с ней.
        if not has_spouse and _SPOUSE_IN_REQUEST.search(text):
            for match in reversed(list(_SPOUSE_IN_REQUEST.finditer(text))):
                generator._replace_span_in_paragraph(par, match.start(), match.end(), "")
            text = generator._paragraph_text(par)

        condition = next((c for c in FAMILY_CONDITIONS if f"[{c}]" in text), None)
        if condition:
            if condition == keep:
                # Маркер-ворота в акте не печатается.
                start = text.index(f"[{condition}]")
                generator._replace_span_in_paragraph(par, start, start + len(condition) + 2, "")
            else:
                _remove_paragraph(par)
            continue

        if any(f"[{marker}]" in text for marker, _ in MARRIAGE_RECORD):
            if not (has_spouse and any(_has(values.get(field)) for _, field in MARRIAGE_RECORD)):
                _remove_paragraph(par)
            continue

        if not has_spouse and f"[{SPOUSE_NAME}]" in text:
            _remove_paragraph(par)
            continue

        slot = next(
            (n for n in range(1, MAX_CHILDREN + 1) if f"[{CHILD_NAME}.{n}]" in text), None
        )
        if slot is not None and slot not in slots:
            _remove_paragraph(par)
            continue

        if not has_children and any(f"[{m}]" in text for m in GUARDIANSHIP):
            _remove_paragraph(par)
            continue

        # Запрос в Госавтоинспекцию суд делает всегда, а фиксирует наличие авто
        # только когда должник его указал.
        if f"[{VEHICLE}]" in text and not _has(values.get("vehicleDescription")):
            _remove_paragraph(par)
