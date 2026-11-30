"""Определение органа опеки по адресу регистрации должника (Ростов-на-Дону)."""

import re
from typing import Dict, List, Optional, Tuple

import resources

GUARDIANSHIP_OFFICES = {
    строка["DISTRICT"]: {"NAME": строка["NAME"], "ADDRESS": строка["ADDRESS"]}
    for строка in resources.read_table("guardianship_offices.csv")
}
ROSTOV_STREETS = [
    (строка["NAME"], строка["TYPE"], строка["DISTRICT"])
    for строка in resources.read_table("rostov_streets.csv")
]

# Сокращения видов улиц из адресов заявлений -> вид, как он назван в реестре.
_STREET_KINDS = {
    "ул": "улица",
    "улица": "улица",
    "пер": "переулок",
    "переулок": "переулок",
    "пр": "проспект",
    "просп": "проспект",
    "пр-кт": "проспект",
    "проспект": "проспект",
    "пл": "площадь",
    "площадь": "площадь",
    "б-р": "бульвар",
    "бул": "бульвар",
    "бульвар": "бульвар",
}

_KIND_WORDS = "|".join(sorted((re.escape(k) for k in _STREET_KINDS), key=len, reverse=True))

# Вид стоит до названия («ул. Ларина») либо после него («Ларина ул»).
_STREET_RE = re.compile(
    rf"(?:(?P<kind1>{_KIND_WORDS})\.?\s+(?P<name1>[^,;]+?)"
    rf"|(?P<name2>[^,;]+?)\s+(?P<kind2>{_KIND_WORDS})\.?)"
    r"(?=\s*(?:,|;|$))",
    re.IGNORECASE,
)

# Хвост названия улицы: номер дома и всё, что за ним («Ларина, д. 19/2» -> «Ларина»).
_HOUSE_TAIL = re.compile(
    r"\s*(?:,|\s)\s*(?:д(?:ом)?\.?|влд\.?|зд\.?)?\s*\d+[\w/-]*\s*$",
    re.IGNORECASE,
)

_ORDINAL = re.compile(r"\b(\d+)\s*-?\s*(?:я|ая|й|ий|ый|е|ое)\b", re.IGNORECASE)

_ROSTOV_CITY = re.compile(r"ростов\w*\s*[-\s]\s*на\s*[-\s]\s*дону", re.IGNORECASE)


def _normalize_name(value: str) -> str:
    """Каноничный вид названия улицы: регистр, ё/е, кавычки, порядковый номер."""
    text = value.replace(" ", " ").replace("ё", "е").replace("Ё", "Е").lower()
    text = re.sub(r"[«»\"'`]", " ", text)
    text = _HOUSE_TAIL.sub("", text)
    text = _ORDINAL.sub(lambda m: f"{m.group(1)}-я", text)
    return re.sub(r"[\s.]+", " ", text).strip(" ,.-")


_INDEX: Dict[Tuple[str, str], List[str]] = {}
_INDEX_BY_NAME: Dict[str, List[str]] = {}
for _name, _kind, _district in ROSTOV_STREETS:
    _key = _normalize_name(_name)
    _INDEX.setdefault((_key, _kind), []).append(_district)
    _INDEX_BY_NAME.setdefault(_key, []).append(_district)


def available_districts() -> List[str]:
    """Районы Ростова, для которых известен орган опеки (для выбора на форме)."""
    return sorted(GUARDIANSHIP_OFFICES)


def office_by_district(district: Optional[str]) -> Optional[Dict[str, str]]:
    """Наименование и адрес органа опеки района; None для неизвестного района."""
    if not district:
        return None
    key = district.replace("район", "").replace("Район", "").strip().strip(",.")
    key = key.replace("ё", "е").replace("Ё", "Е")
    for known in GUARDIANSHIP_OFFICES:
        if known.replace("ё", "е").lower() == key.lower():
            return dict(GUARDIANSHIP_OFFICES[known])
    return None


def districts_by_address(address: Optional[str]) -> List[str]:
    """Районы-кандидаты по адресу: пусто — улица не опознана, больше одного —
    название встречается в нескольких районах и выбор остаётся за юристом."""
    # «Ростовская область» городом не является: нужен сам Ростов-на-Дону.
    if not address or not _ROSTOV_CITY.search(address):
        return []
    candidates: List[str] = []
    for match in _STREET_RE.finditer(address):
        raw_name = match.group("name1") or match.group("name2") or ""
        raw_kind = match.group("kind1") or match.group("kind2") or ""
        kind = _STREET_KINDS.get(raw_kind.lower().strip("."))
        name = _normalize_name(raw_name)
        if not name or not kind:
            continue
        found = _INDEX.get((name, kind)) or _INDEX_BY_NAME.get(name) or []
        # Улица у города и улица у органа опеки в одном адресе не встречаются,
        # поэтому первое же опознанное название считаем адресом должника.
        if found:
            candidates = sorted(set(found))
            break
    return candidates


def resolve_guardianship(address: Optional[str]) -> Tuple[Optional[str], List[str]]:
    """Район по адресу и список кандидатов. Район возвращается только при
    однозначном совпадении; иначе None и кандидаты — для выбора на форме."""
    candidates = districts_by_address(address)
    return (candidates[0] if len(candidates) == 1 else None), candidates
