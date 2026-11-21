"""Семейное положение должника-самобанкрота: супруг(а) и несовершеннолетние дети."""

import re
from typing import Any, Dict, List, Optional

from guardianship_registry import office_by_district, resolve_guardianship
from morph_utils import get_name_morph, match_original_case

# Слотов под детей в шаблонах пять: больше в заявлениях не встречается,
# остальных судья вписывает вручную.
MAX_CHILDREN = 5

# Апостроф внутри имени — след распознавания («София 'Алексеевна»), а не опечатка.
_WORD = r"['`]?[А-ЯЁ][а-яё'`\-]+"
_FIO = rf"{_WORD}\s+{_WORD}(?:\s+{_WORD})?"
_DATE = r"\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}"
_DATE_WORDS = r"«?\d{1,2}»?\s+[а-яё]+\s+\d{4}"
_CERT = r"[IVXLCА-ЯЁ]{1,6}\s*[-–—]?\s*[А-ЯЁ]{2}\s*№\s*\d+"

# Между «состою» и «в браке» встречается мусор распознавания («я состою. в браке»).
_MARRIED = re.compile(
    r"состо\w+[.,\s]+в\s+(?:зарегистрированном\s+)?браке"
    r"|в\s+(?:зарегистрированном\s+)?браке[.,\s]+состо\w+",
    re.IGNORECASE,
)
_NOT_MARRIED = re.compile(
    r"(?:в\s+(?:зарегистрированном\s+)?браке\s+не\s+состо\w+"
    r"|не\s+состо\w+\s+в\s+(?:зарегистрированном\s+)?браке)",
    re.IGNORECASE,
)

# «состоит в браке с Мирской Анжеликой Петровной», «с гр. Каплуновой Татьяной».
_SPOUSE_AFTER_MARRIAGE = re.compile(
    rf"браке\s+с\s+(?:гр\.?\s*|гражданкой\s+|гражданином\s+)?(?P<fio>{_FIO})",
    re.IGNORECASE,
)
# «Персональные данные моего супруга: Тарасенко Александр Владимирович».
_SPOUSE_LABELLED = re.compile(
    rf"(?:данные\s+)?(?:моего|моей)?\s*супруг[аи]\s*:?\s*(?P<fio>{_FIO})",
    re.IGNORECASE,
)
# Адрес обрывается следующим реквизитом: точка внутри адреса не разделитель
# («двлд З8.дата н место рождения»), поэтому границу задают сами метки.
_ADDRESS_STOP = (
    r"дат\w*\s+\w*\s*место\s+рождения|дат\w*\s+рождения|место\s+рождения"
    r"|паспорт|снилс|инн\b|телефон"
)
_SPOUSE_ADDRESS = re.compile(
    r"супруг[аи][^\n]{0,120}?(?:место\s+регистрации|адрес\s+регистрации|зарегистрирован\w*\s+по\s+адресу)"
    rf"\s*:?\s*(?P<address>[^\n;]+?)(?=\s*(?:{_ADDRESS_STOP})|\s*[.;]\s|\n|$)",
    re.IGNORECASE,
)
_SPOUSE_BIRTH = re.compile(
    rf"супруг[аи][^\n]{{0,400}}?(?:дат\w*\s+\w*\s*место\s+рождения|дат\w*\s+рождения)\s*:?\s*"
    rf"(?P<date>{_DATE}|{_DATE_WORDS})",
    re.IGNORECASE,
)
_MARRIAGE_DATE = re.compile(rf"браке\s+с\s+(?P<date>{_DATE})", re.IGNORECASE)
_MARRIAGE_DATE_TAIL = re.compile(rf"браке\s+с\s+{_FIO}\s+с\s+(?P<date>{_DATE})", re.IGNORECASE)
_MARRIAGE_CERT = re.compile(
    rf"свидетельств\w*\s+(?:о\s+заключении\s+)?брака\s*(?P<cert>{_CERT})", re.IGNORECASE
)
_MARRIAGE_AUTHORITY = re.compile(
    r"выдан\w*\s+(?P<authority>(?:Отдел\w*|Управлени\w*|ЗАГС)[^.;\n]{0,120})", re.IGNORECASE
)

_NO_CHILDREN = re.compile(
    r"(?:детей|несовершеннолетн\w+)[^.;\n]{0,60}?не\s+(?:имеет|имею|содержит|находится|находятся)"
    r"|не\s+имее\w+\s+(?:несовершеннолетн\w+\s+)?детей",
    re.IGNORECASE,
)
# Запись ребёнка: ФИО и дата рождения цифрами или словами, свидетельство — опционально.
_CHILD = re.compile(
    rf"(?P<fio>{_FIO})\s*,?\s*(?P<birth>{_DATE}|{_DATE_WORDS}|\d{{1,2}}\s+[а-яё]+\s+\d{{4}})"
    rf"\s*(?:года\s+рождения|г\.?\s?р\.?)",
    re.IGNORECASE,
)
_CHILD_ANCHOR = re.compile(
    r"(?:на\s+иждивении|иждивен\w+|несовершеннолетн\w+\s+(?:ребен|ребён|дет))",
    re.IGNORECASE,
)
_CHILD_CERT = re.compile(rf"рождении\s*(?:сери\w*\s*)?(?P<cert>{_CERT})", re.IGNORECASE)
_CHILD_CERT_DATE = re.compile(rf"выдан\w*\s*(?P<date>{_DATE_WORDS}|{_DATE})", re.IGNORECASE)


def _clean(value: Optional[str]) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", value.replace(" ", " ")).strip(" ,.;:-–—'`")


# Творительный падеж фамилии -> именительный. Словарь pymorphy этих фамилий не
# знает (разбор уезжает в прилагательное «корсуновый»), поэтому правило ручное.
_SURNAME_FROM_INSTR = {
    "femn": (("овой", "ова"), ("евой", "ева"), ("иной", "ина"), ("ыной", "ына"),
             ("ской", "ская"), ("цкой", "цкая"), ("ей", "яя"), ("ой", "ая")),
    "masc": (("овым", "ов"), ("евым", "ев"), ("иным", "ин"), ("ыным", "ын"),
             ("ским", "ский"), ("цким", "цкий"), ("им", "ий"), ("ым", "ый")),
}


def _surname_from_instrumental(token: str, gender: Optional[str]) -> str:
    for ending, nominative in _SURNAME_FROM_INSTR.get(gender or "", ()):  # type: ignore[arg-type]
        if token.lower().endswith(ending):
            return match_original_case(token, token[: -len(ending)].lower() + nominative)
    return token


def _word_from_instrumental(morph, token: str) -> str:
    """Имя или отчество из творительного в именительный средствами словаря."""
    for parse in morph.parse(token):
        if "ablt" not in str(parse.tag):
            continue
        inflected = parse.inflect({"nomn"})
        if inflected and inflected.word:
            return match_original_case(token, inflected.word)
    return token


def _from_instrumental(fio: str) -> str:
    """ФИО из творительного в именительный: в заявлении супруг назван косвенно
    («состоит в браке с Мирской Анжеликой Петровной»), в акте нужен именительный.
    Род — по отчеству; несклоняемая фамилия («Тарасенко») остаётся как есть."""
    morph = get_name_morph()
    if not morph or not fio:
        return fio
    low = fio.lower()
    # Отчество тоже стоит в косвенном падеже: «Петровной», «Ивановичем».
    gender = "masc" if "вич" in low else ("femn" if re.search(r"вн[аоы]", low) else None)
    tokens = fio.split()
    return " ".join(
        _surname_from_instrumental(token, gender) if index == 0 else _word_from_instrumental(morph, token)
        for index, token in enumerate(tokens)
    )


def _normalize_text(text: str) -> str:
    """Каноничный вид для сопоставления: неразрывные пробелы и переносы строк."""
    return re.sub(r"[ \t]+", " ", (text or "").replace(" ", " "))


def detect_marital_status(text: str) -> str:
    """«married», «single» или пустая строка, если в заявлении об этом не сказано.
    Отрицание проверяется первым: «в браке не состою» содержит и слова брака."""
    body = _normalize_text(text)
    if _NOT_MARRIED.search(body):
        return "single"
    if _MARRIED.search(body):
        return "married"
    return ""


def extract_spouse(text: str) -> Dict[str, str]:
    """Реквизиты супруга(и) из блока о семейном положении. Пустой словарь —
    сведений нет; поля заполняются независимо друг от друга."""
    body = _normalize_text(text)
    if detect_marital_status(body) != "married":
        return {}

    spouse: Dict[str, str] = {}
    instrumental = _SPOUSE_AFTER_MARRIAGE.search(body)
    match = instrumental or _SPOUSE_LABELLED.search(body)
    if match:
        name = _clean(match.group("fio")).replace("'", "")
        spouse["spouseName"] = _from_instrumental(name) if instrumental else name

    address = _SPOUSE_ADDRESS.search(body)
    if address:
        spouse["spouseAddress"] = _clean(address.group("address"))

    birth = _SPOUSE_BIRTH.search(body)
    if birth:
        spouse["spouseBirthDate"] = _clean(birth.group("date"))

    date = _MARRIAGE_DATE_TAIL.search(body) or _MARRIAGE_DATE.search(body)
    if date:
        spouse["marriageDate"] = _clean(date.group("date"))

    cert = _MARRIAGE_CERT.search(body)
    if cert:
        spouse["marriageCertificate"] = _clean(cert.group("cert"))
        authority = _MARRIAGE_AUTHORITY.search(body[cert.end() : cert.end() + 200])
        if authority:
            spouse["marriageAuthority"] = _clean(authority.group("authority"))

    return spouse


def extract_children(text: str) -> List[Dict[str, str]]:
    """Несовершеннолетние дети на иждивении. Якорь — слова об иждивении рядом с
    записью, иначе под шаблон попадают сам должник и его супруг."""
    body = _normalize_text(text)
    children: List[Dict[str, str]] = []
    seen = set()
    for sentence in re.split(r"(?<=[.;])\s+", body):
        if not _CHILD_ANCHOR.search(sentence) or _NO_CHILDREN.search(sentence):
            continue
        matches = list(_CHILD.finditer(sentence))
        for index, match in enumerate(matches):
            name = _clean(match.group("fio")).replace("'", "")
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            child = {"childName": name, "childBirthDate": _clean(match.group("birth"))}
            # Хвост записи — до начала следующей: свидетельство относится к своему
            # ребёнку, а жадный хвост съедал бы соседние записи.
            end = matches[index + 1].start() if index + 1 < len(matches) else len(sentence)
            tail = sentence[match.end() : end]
            cert = _CHILD_CERT.search(tail)
            if cert:
                child["childCertificate"] = _clean(cert.group("cert"))
                cert_date = _CHILD_CERT_DATE.search(tail[cert.end() :])
                if cert_date:
                    child["childCertificateDate"] = _clean(cert_date.group("date"))
            children.append(child)
            if len(children) >= MAX_CHILDREN:
                return children
    return children


# Запись о транспортном средстве в описи имущества должника.
_VEHICLE = re.compile(
    r"(?:автомобил\w*|транспортн\w+\s+средств\w*|марка)\s*:?\s*(?P<body>[^\n;]{5,160})",
    re.IGNORECASE,
)
# Контексты, где машина названа, но должнику НЕ принадлежит: проданная за три
# года сделка и цитата закона «сделок с транспортными средствами не совершал».
_VEHICLE_NOT_OWNED = re.compile(
    r"не\s+совершал|не\s+участвовал|прода\w+|купли-продаж|сделк\w*|отчужд\w*|не\s+имее\w+",
    re.IGNORECASE,
)
# В записи об авто есть марка, год или VIN. Без них это проза вокруг слова
# «транспортное средство», и она уезжала в акт как имущество должника.
_VEHICLE_BODY_OK = re.compile(r"\d|[A-Za-z]|[А-ЯЁ]{3}")


def extract_vehicles(text: str) -> List[str]:
    """Транспортные средства в собственности должника, как они названы в описи.
    Проданные и упомянутые в отрицании записи не берутся."""
    vehicles: List[str] = []
    # Перечень имущества идёт через «;», и отрицание в соседнем пункте
    # («имущественные права — не имеет») не должно гасить запись об авто.
    for line in re.split(r"[\n.;]", _normalize_text(text)):
        if _VEHICLE_NOT_OWNED.search(line):
            continue
        match = _VEHICLE.search(line)
        if not match:
            continue
        value = _clean(match.group("body"))
        if value and not _VEHICLE_BODY_OK.search(value):
            continue
        if value and value not in vehicles:
            vehicles.append(value)
    return vehicles


def extract_family(text: str) -> Dict[str, Any]:
    """Семейное положение целиком: статус, супруг(а), дети."""
    status = detect_marital_status(text)
    return {
        "maritalStatus": status,
        "spouse": extract_spouse(text),
        "children": extract_children(text),
    }


def fill_family_fields(fields: Dict[str, Any], text: str) -> Dict[str, Any]:
    """Раскладывает семейное положение по плоским полям формы и подбирает орган
    опеки по адресу должника. Орган опеки нужен только при детях."""
    family = extract_family(text)
    fields["maritalStatus"] = family["maritalStatus"]
    for key, value in family["spouse"].items():
        fields[key] = value

    vehicles = extract_vehicles(text)
    if vehicles:
        fields["vehicleDescription"] = "; ".join(vehicles)

    for index, child in enumerate(family["children"], start=1):
        for key, value in child.items():
            fields[f"{key}_{index}"] = value

    if family["children"]:
        district, candidates = resolve_guardianship(str(fields.get("applicantAddress") or ""))
        if district:
            fields["guardianshipDistrict"] = district
            office = office_by_district(district) or {}
            fields["guardianshipName"] = office.get("NAME", "")
            fields["guardianshipAddress"] = office.get("ADDRESS", "")
        elif candidates:
            # Улица есть в нескольких районах — район выбирает юрист на форме.
            fields["guardianshipDistrictOptions"] = ", ".join(candidates)
    return family
