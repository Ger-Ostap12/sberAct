"""Определение органа опеки по адресу регистрации должника."""

import pytest

from app.guardianship_registry import (
    available_districts,
    districts_by_address,
    office_by_district,
    resolve_guardianship,
)


def test_все_восемь_районов_с_органом_опеки():
    districts = available_districts()
    assert len(districts) == 8
    for district in districts:
        office = office_by_district(district)
        assert office and office["NAME"] and office["ADDRESS"]


@pytest.mark.parametrize(
    "address,district",
    [
        ("344068, г. Ростов-на-Дону, ул. Ларина, д. 19/2", None),  # улица в двух районах
        ("344002, г. Ростов-на-Дону, ул. Суворова, д. 76", "Кировский"),
        ("344002, г. Ростов-на-Дону, ул. Московская, д. 76", None),  # Кировский и Ленинский
        ("344101, г. Ростов-на-Дону, ул. 1-я Баррикадная, 48", "Железнодорожный"),
        ("344029, г. Ростов-на-Дону, ул. Металлургическая, 110/1", "Первомайский"),
    ],
)
def test_район_по_адресу(address, district):
    assert resolve_guardianship(address)[0] == district


def test_улица_в_двух_районах_даёт_кандидатов():
    district, candidates = resolve_guardianship("г. Ростов-на-Дону, ул. Ларина, д. 19/2")
    assert district is None
    assert len(candidates) == 2 and "Октябрьский" in candidates


def test_вид_улицы_после_названия():
    assert resolve_guardianship("Ростов-на-Дону, Суворова ул, 76")[0] == "Кировский"


def test_порядковый_номер_и_ё():
    # «1-ая» и «1-я» — одна улица; реестр хранит форму «1-я».
    assert resolve_guardianship("г. Ростов-на-Дону, ул. 1-ая Баррикадная, 48")[0] == "Железнодорожный"


def test_другой_город_не_определяется():
    assert resolve_guardianship("344000, г. Таганрог, ул. Московская, 76") == (None, [])
    assert districts_by_address(None) == []
    assert districts_by_address("") == []


def test_неизвестная_улица_не_угадывается():
    assert resolve_guardianship("г. Ростов-на-Дону, ул. Несуществующая, 1") == (None, [])


def test_район_по_имени_с_словом_район():
    office = office_by_district("Советский район")
    assert office and "Советского" in office["NAME"]
    assert office_by_district("Марсианский") is None
    assert office_by_district(None) is None
