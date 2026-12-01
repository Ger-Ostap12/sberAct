"""Контракт менеджера шаблонов в той части, которой пользуется API.

Наружу уходит ровно `get_all_templates()` — список для выпадающего списка на
форме. Остальные методы класса (add/update/delete/export/import/search/
validate) вызовов в приложении не имеют: см. отчёт блока 4 в §T.6.
"""
import os
import sys

import pytest

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

from template_manager import TemplateManager  # noqa: E402

ОБЯЗАТЕЛЬНЫЕ_КЛЮЧИ = {"id", "name", "description", "category", "fields"}


@pytest.fixture(scope="module")
def менеджер():
    return TemplateManager()


def test_список_шаблонов_не_пуст(менеджер):
    assert менеджер.get_all_templates()


def test_у_каждого_шаблона_есть_ключи_формы(менеджер):
    for шаблон in менеджер.get_all_templates():
        assert ОБЯЗАТЕЛЬНЫЕ_КЛЮЧИ <= set(шаблон), шаблон.get("id")


def test_идентификаторы_уникальны(менеджер):
    ids = [шаблон["id"] for шаблон in менеджер.get_all_templates()]
    assert len(ids) == len(set(ids))


def test_поиск_по_идентификатору(менеджер):
    первый = менеджер.get_all_templates()[0]
    assert менеджер.get_template_by_id(первый["id"]) is первый


def test_неизвестный_идентификатор_это_none(менеджер):
    assert менеджер.get_template_by_id("такого-шаблона-нет") is None


def test_поля_шаблона_описаны_полностью(менеджер):
    """Каждое поле обязано нести имя, подпись и тип: по ним строится форма."""
    for шаблон in менеджер.get_all_templates():
        for поле in шаблон["fields"]:
            assert {"name", "label", "type"} <= set(поле), (шаблон["id"], поле)


def test_проверка_данных_ловит_незаполненное_обязательное(менеджер):
    шаблон = next((т for т in менеджер.get_all_templates()
                   if any(п.get("required") for п in т["fields"])), None)
    if шаблон is None:
        pytest.skip("обязательных полей в шаблонах нет")
    итог = менеджер.validate_template_data(шаблон["id"], {})
    assert итог["valid"] is False and итог["errors"]


def test_проверка_данных_неизвестного_шаблона(менеджер):
    итог = менеджер.validate_template_data("нет-такого", {})
    assert итог["valid"] is False
    assert "не найден" in итог["errors"][0]
