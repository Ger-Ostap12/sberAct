"""Очередь проверок: помеченные, резолютивные, многокандидатные, medium."""
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "tools")))

from llm import checks, field_queue  # noqa: E402
from llm.resolutive_fields import RESOLUTIVE_FIELDS  # noqa: E402


def задача(field, кандидатов=1):
    return {"field": field, "fragment": "ф", "ask": "в",
            "candidates": ["%d" % i for i in range(кандидатов)]}


def поля(tasks):
    return [t["field"] for t in tasks]


РАЗБОР = {
    "fieldIssues": [{"field": "creditorInn", "reason": "в записи стороны другой реквизит"}],
    "fieldQuality": {
        "creditorInn": {"level": "low"},
        "totalDebt": {"level": "medium"},
        "debtorPhone": {"level": "medium"},
        "sroName": {"level": "high"},
    },
}


def test_помеченное_поле_идёт_первым_даже_если_пришло_последним():
    порядок = field_queue.order_tasks(
        [задача("debtorPhone"), задача("totalDebt"), задача("creditorInn")], РАЗБОР)
    assert поля(порядок)[0] == "creditorInn"


def test_резолютивное_раньше_обычного_medium():
    порядок = field_queue.order_tasks([задача("debtorPhone"), задача("totalDebt")], РАЗБОР)
    assert поля(порядок) == ["totalDebt", "debtorPhone"]


def test_многокандидатное_раньше_одинокого_medium():
    порядок = field_queue.order_tasks(
        [задача("debtorPhone"), задача("sroName", кандидатов=3)], РАЗБОР)
    assert поля(порядок) == ["sroName", "debtorPhone"]


def test_внутри_очереди_раньше_тот_у_кого_кандидатов_больше():
    порядок = field_queue.order_tasks(
        [задача("totalDebt", кандидатов=2), задача("principalDebt", кандидатов=5)], РАЗБОР)
    assert поля(порядок) == ["principalDebt", "totalDebt"]


def test_пометка_перебивает_резолютивность():
    """Поле и помечено, и резолютивно: смотреть его надо первым."""
    разбор = {"fieldIssues": [{"field": "totalDebt", "reason": "не сходится"}],
              "fieldQuality": {"totalDebt": {"level": "low"}}}
    порядок = field_queue.order_tasks(
        [задача("caseNumber", кандидатов=4), задача("totalDebt")], разбор)
    assert поля(порядок) == ["totalDebt", "caseNumber"]


def test_незнакомое_поле_уходит_в_конец():
    порядок = field_queue.order_tasks(
        [задача("чтотоСвоё"), задача("debtorPhone"), задача("totalDebt")], РАЗБОР)
    assert поля(порядок) == ["totalDebt", "debtorPhone", "чтотоСвоё"]


def test_равные_задачи_сохраняют_порядок_документа():
    задачи = [задача("debtorPhone"), задача("debtorEmail"), задача("debtorFax")]
    разбор = {"fieldQuality": {f: {"level": "medium"} for f in
                               ("debtorPhone", "debtorEmail", "debtorFax")}}
    assert поля(field_queue.order_tasks(задачи, разбор)) == поля(задачи)


def test_пустой_и_отсутствующий_разбор_не_ломают():
    assert field_queue.order_tasks([], {}) == []
    assert field_queue.order_tasks(None, None) == []
    assert поля(field_queue.order_tasks([задача("totalDebt")], None)) == ["totalDebt"]


def test_пометка_без_имени_поля_не_мешает():
    разбор = {"fieldIssues": [{"reason": "без поля"}, None]}
    assert поля(field_queue.order_tasks([задача("totalDebt")], разбор)) == ["totalDebt"]


def test_сборка_задач_идёт_через_очередь(monkeypatch):
    monkeypatch.setattr(checks, "collect_tasks",
                        lambda result: [задача("debtorPhone"), задача("creditorInn")])
    assert поля(checks.build_tasks(РАЗБОР)) == ["creditorInn", "debtorPhone"]


def test_реестр_резолютивных_полей_не_разошёлся_с_картой_маркеров():
    """Имена полей реестра обязаны существовать в карте document_generator:
    иначе переименование поля молча выключит его из очереди."""
    import resolutive_fields as tool

    известные = set(tool.field_mapping())
    assert RESOLUTIVE_FIELDS
    assert not (set(RESOLUTIVE_FIELDS) - известные)


def test_в_реестре_есть_суммы_и_стороны():
    """Резолютивка всегда называет суммы и того, с кого взыскивают."""
    for field in ("totalDebt", "principalDebt", "applicantName", "caseNumber"):
        assert field in RESOLUTIVE_FIELDS
