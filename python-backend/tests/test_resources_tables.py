"""Справочники читаются из файлов: состав и опорные значения не изменились."""
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

import resources  # noqa: E402


def test_каталог_справочников_существует():
    assert resources.data_dir().is_dir()


@pytest.mark.parametrize("имя, строк, колонки", [
    ("fns_offices.csv", 2610, ("NAIMK", "NAIM_FULL", "ADDRESS")),
    ("guardianship_offices.csv", 8, ("DISTRICT", "NAME", "ADDRESS")),
    ("rostov_streets.csv", 2782, ("NAME", "TYPE", "DISTRICT")),
])
def test_состав_справочника(имя, строк, колонки):
    таблица = resources.read_table(имя)
    assert len(таблица) == строк
    assert tuple(таблица[0]) == колонки
    # Пустой адрес в выгрузке ФНС встречается, и реестр такие записи пропускает;
    # ключевая колонка пустой быть не может — по ней строится индекс.
    assert all(строка[колонки[0]] for строка in таблица)


def test_опорные_значения_фнс():
    # Центральный орган и инспекция с номером: по ним строятся оба вида ключей.
    таблица = resources.read_table("fns_offices.csv")
    по_имени = {строка["NAIMK"]: строка for строка in таблица}
    assert по_имени["ФНС России"]["ADDRESS"] == "127381, Москва г, Неглинная ул, 23"
    инспекция = по_имени["Межрайонная ИФНС России № 2 по Республике Адыгея"]
    assert инспекция["ADDRESS"].startswith("385600, Адыгея Респ")


def test_опорные_значения_опеки():
    import guardianship_registry as gr

    офис = gr.office_by_district("Ворошиловский")
    assert офис["NAME"] == "Отдел образования Ворошиловского района"
    assert офис["ADDRESS"] == "344113, город Ростов-на-Дону, пр. Королева 25 г"
    assert len(gr.available_districts()) == 8


def test_улица_доезжает_до_района():
    import guardianship_registry as gr

    assert gr.districts_by_address("г. Ростов-на-Дону, ул. Ясная, 1") == ["Железнодорожный"]


def test_адрес_налогового_органа_находится():
    import fns_registry as fr

    адрес = fr.resolve_address("Межрайонная ИФНС России № 2 по Республике Адыгея")
    assert адрес and адрес.startswith("385600")
