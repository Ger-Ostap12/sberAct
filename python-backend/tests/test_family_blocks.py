"""Семейные блоки самобанкротного акта: абзацы живут только при своих данных.

Тексты абзацев взяты из размеченных шаблонов «… полный текст самобанкротство».
"""
import re

import pytest
from document_generator import DocumentGenerator
from docx import Document

SPOUSE = "[1500] ([1501] года рождения)"
SPOUSE_ABLT = "[1500.3] ([1501] года рождения)"
NO_FAMILY = "[1506]Должник не состоит в зарегистрированном браке, несовершеннолетних детей не имеет."
SPOUSE_ONLY = f"[1507]Должник состоит в зарегистрированном браке с {SPOUSE_ABLT}, несовершеннолетних детей не имеет."
CHILDREN_ONLY = "[1508]Должник не состоит в зарегистрированном браке. На иждивении должника находятся несовершеннолетние дети:"
SPOUSE_AND_CHILDREN = f"[1509]Должник состоит в зарегистрированном браке с {SPOUSE_ABLT}. На иждивении должника находятся несовершеннолетние дети:"
MOTIVATION = [NO_FAMILY, SPOUSE_ONLY, CHILDREN_ONLY, SPOUSE_AND_CHILDREN]
CHILD_SLOTS = [
    f"[1510.{n}] ([1511.{n}] года рождения), свидетельство о рождении [1512.{n}] от [1513.{n}];"
    for n in range(1, 6)
]
MARRIAGE_RECORD = "Брак зарегистрирован [1503], свидетельство о заключении брака [1504], выдано [1505]."
SPOUSE_PARTY = (
    "Привлечь к участию в деле о банкротстве в качестве заинтересованного лица супругу "
    "должника – [1500], адрес регистрации: [1502]."
)
GUARDIANSHIP = (
    "Привлечь к участию в рассмотрении дела о банкротстве должника орган опеки "
    "и попечительства – [1520] ([1521])."
)
GIBDD = (
    "Обязать Управление Госавтоинспекции ГУ МВД России по Ростовской области представить "
    "в отношении должника - [2.1] ([3] года рождения) и супруги должника – [1500] "
    "([1501] года рождения) сведения о зарегистрированных транспортных средствах."
)

VEHICLE = ("Согласно представленным должником сведениям, за ним зарегистрировано "
           "транспортное средство – [1530].")
TEMPLATE = MOTIVATION + CHILD_SLOTS + [MARRIAGE_RECORD, VEHICLE, SPOUSE_PARTY, GUARDIANSHIP, GIBDD]

SELF = {"entityType": "individual", "obligations": [], "selectedApplicationKind": "self"}


@pytest.fixture(scope="module")
def gen():
    return DocumentGenerator()


def render(gen, data, paragraphs=None):
    doc = Document()
    for text in paragraphs or TEMPLATE:
        doc.add_paragraph(text)
    gen.replace_document_data(doc, {**SELF, **data})
    return [re.sub(r"\s+", " ", p.text).strip() for p in doc.paragraphs if p.text.strip()]


SPOUSE_DATA = {"spouseName": "Каплунова Татьяна Леонидовна", "spouseBirthDate": "12.05.1986",
               "spouseAddress": "г. Ростов-на-Дону, ул. Суворова, д. 10"}
CHILD_DATA = {"childName_1": "Каплунов Евгений Витальевич", "childBirthDate_1": "29.08.2011"}
OFFICE = {"guardianshipName": "МКУ Отдел образования Кировского района",
          "guardianshipAddress": "344002, г. Ростов-на-Дону, ул. Московская, 76"}


def test_без_супруги_и_детей_остаётся_одна_формулировка(gen):
    texts = render(gen, {})
    assert texts[0] == "Должник не состоит в зарегистрированном браке, несовершеннолетних детей не имеет."
    assert not any("На иждивении" in t for t in texts)
    assert not any("супругу должника" in t for t in texts)
    assert not any("орган опеки" in t for t in texts)
    assert "[" not in " ".join(texts).replace("[2.1]", "").replace("[3]", "")


def test_только_супруга(gen):
    texts = render(gen, SPOUSE_DATA)
    assert texts[0] == (
        "Должник состоит в зарегистрированном браке с Каплуновой Татьяной Леонидовной "
        "(12.05.1986 года рождения), несовершеннолетних детей не имеет."
    )
    assert any(t.startswith("Привлечь к участию в деле о банкротстве") for t in texts)
    assert not any("орган опеки" in t for t in texts)


def test_супруга_и_ребёнок(gen):
    texts = render(gen, {**SPOUSE_DATA, **CHILD_DATA, **OFFICE})
    assert texts[0].endswith("На иждивении должника находятся несовершеннолетние дети:")
    assert "Каплуновой Татьяной Леонидовной" in texts[0]
    assert texts[1].startswith("Каплунов Евгений Витальевич (29.08.2011 года рождения)")
    # Пустых слотов детей в акте нет.
    assert sum(1 for t in texts if "года рождения)," in t) == 1
    assert any("орган опеки" in t and "Московская" in t for t in texts)


def test_ребёнок_без_супруги(gen):
    texts = render(gen, {**CHILD_DATA, **OFFICE})
    assert texts[0] == (
        "Должник не состоит в зарегистрированном браке. На иждивении должника "
        "находятся несовершеннолетние дети:"
    )
    assert not any("супругу должника" in t for t in texts)
    assert any("орган опеки" in t for t in texts)


def test_несколько_детей_по_слотам(gen):
    data = {**CHILD_DATA, **OFFICE,
            "childName_2": "Каплунова Мария Витальевна", "childBirthDate_2": "01.02.2015"}
    texts = render(gen, data)
    assert any("Каплунов Евгений Витальевич" in t for t in texts)
    assert any("Каплунова Мария Витальевна" in t for t in texts)
    assert not any("[1510" in t for t in texts)


def test_запрос_в_гибдд_без_супруги_теряет_только_вставку(gen):
    texts = render(gen, {"applicantNameGenitive": "Иванова Ивана Ивановича", "birthDate": "01.01.1980"},
                   paragraphs=[GIBDD])
    assert texts == [
        "Обязать Управление Госавтоинспекции ГУ МВД России по Ростовской области представить "
        "в отношении должника - Иванова Ивана Ивановича (01.01.1980 года рождения) сведения "
        "о зарегистрированных транспортных средствах."
    ]


def test_запрос_в_гибдд_с_супругой(gen):
    texts = render(gen, {**SPOUSE_DATA, "applicantNameGenitive": "Иванова Ивана Ивановича"},
                   paragraphs=[GIBDD])
    assert "и супруги должника – Каплунова Татьяна Леонидовна (12.05.1986 года рождения)" in texts[0]


def test_абзац_о_свидетельстве_брака_без_реквизитов_уходит(gen):
    assert render(gen, SPOUSE_DATA, paragraphs=[MARRIAGE_RECORD]) == []
    texts = render(gen, {**SPOUSE_DATA, "marriageCertificate": "Ш-АН № 695627",
                         "marriageDate": "06.09.2024"}, paragraphs=[MARRIAGE_RECORD])
    # Орган ЗАГС не назван — на его месте обычный пропуск для юриста.
    assert texts == [
        "Брак зарегистрирован 06.09.2024, свидетельство о заключении брака Ш-АН № 695627, выдано ******."
    ]


def test_в_обычном_акте_семейные_ворота_не_работают(gen):
    # Не самобанкрот: абзацы шаблона остаются как есть, ворота не применяются
    # только к суммам; семейные абзацы в таких шаблонах не встречаются.
    texts = render(gen, {"selectedApplicationKind": "other", **SPOUSE_DATA})
    assert any("Каплунова Татьяна Леонидовна" in t for t in texts)


@pytest.mark.parametrize("name,ablt", [
    ("Каплунова Татьяна Леонидовна", "Каплуновой Татьяной Леонидовной"),
    ("Мирская Анжелика Петровна", "Мирской Анжеликой Петровной"),
    ("Федоренко Александра Александровна", "Федоренко Александрой Александровной"),
    ("Каплунов Евгений Витальевич", "Каплуновым Евгением Витальевичем"),
])
def test_творительный_падеж_супруга(gen, name, ablt):
    from family_blocks import _spouse_instrumental

    assert _spouse_instrumental(name, gen) == ablt


def test_абзац_об_авто_только_при_указанном_транспорте(gen):
    assert render(gen, {}, paragraphs=[VEHICLE]) == []
    texts = render(gen, {"vehicleDescription": "ВАЗ 21703, 2007 года, VIN XTA21703070011431"},
                   paragraphs=[VEHICLE])
    assert texts == [
        "Согласно представленным должником сведениям, за ним зарегистрировано "
        "транспортное средство – ВАЗ 21703, 2007 года, VIN XTA21703070011431."
    ]


def test_запрос_в_гибдд_остаётся_и_без_авто(gen):
    # Карточки учёта суд истребует всегда — абзац запроса не зависит от [1530].
    texts = render(gen, {"applicantNameGenitive": "Иванова Ивана Ивановича"}, paragraphs=[GIBDD])
    assert texts and "Госавтоинспекции" in texts[0]
