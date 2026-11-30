"""Фоновая проверка полей: форма не ждёт, результаты растут, отмена работает."""
import asyncio
import os
import sys
import time

import pytest
from fastapi import HTTPException

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import llm_api  # noqa: E402
from llm import budget as llm_budget  # noqa: E402
from llm import checks  # noqa: E402
from llm import server as llm_server  # noqa: E402

main = pytest.importorskip("main")

# Кандидаты обязаны стоять во фрагменте дословно: значение поля всегда берётся
# из документа, и недословный кандидат слой не принимает (пункт 7.10).
ЗАДАЧА = {"field": "principalDebt", "fragment": "Долг 100 руб., пени 200 руб.",
          "ask": "Какой это долг?", "candidates": ["100", "200"]}


@pytest.fixture(autouse=True)
def чистый_слой(monkeypatch):
    """Модель на машине тестов не нужна: слой доступен и уже прогрет."""
    monkeypatch.setattr(llm_server, "available", lambda: True)
    monkeypatch.setattr(llm_server, "healthy", lambda *a, **k: True)
    llm_api._CHECKS.clear()
    # Отключение слоя живёт до перезапуска процесса: без сброса медленные
    # проверки одного теста глушат прогон во всех следующих файлах.
    llm_budget.reset()
    yield
    for job in llm_api._CHECKS.values():
        job["cancel"] = True
    llm_api._CHECKS.clear()
    llm_budget.reset()


def разобрать(text, llm=True):
    """Зовём обработчик напрямую: так виден и ответ, и поставленная задача."""
    from api.routers import analysis

    from api import deps

    return asyncio.run(analysis.analyze_text(
        analysis.AnalyzeTextRequest(text=text, llm=llm), deps.document_analyzer))


def поставить(raw_text="текст заявления"):
    return asyncio.run(llm_api.create_checks(
        llm_api.ChecksRequest(rawText=raw_text)))["job_id"]


def состояние(job_id):
    return asyncio.run(llm_api.checks_status(job_id))


def дождаться(job_id, сек=10.0):
    крайний = time.time() + сек
    while time.time() < крайний:
        ответ = состояние(job_id)
        if ответ["status"] in ("done", "error", "cancelled"):
            return ответ
        time.sleep(0.02)
    return состояние(job_id)


def test_прогон_отдаёт_номер_выбранного_кандидата(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 2, "logprob": -0.01})
    итог = []
    checks.run_checks([ЗАДАЧА], итог.append)
    один = итог[0]
    assert (один["field"], один["index"], один["value"]) == ("principalDebt", 2, "200")
    assert один["logprob"] == -0.01


def test_ноль_это_ни_один_а_не_значение(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 0, "logprob": -0.5})
    итог = []
    checks.run_checks([ЗАДАЧА], итог.append)
    assert итог[0]["index"] == 0 and итог[0]["value"] is None


def test_молчание_слоя_тоже_результат(monkeypatch):
    monkeypatch.setattr(checks.client, "choose", lambda f, a, c: None)
    итог = []
    checks.run_checks([ЗАДАЧА], итог.append)
    один = итог[0]
    assert (один["index"], один["value"], один["logprob"]) == (None, None, None)
    assert один["verdict"] == "silent" and один["issue"] is None


def test_отмена_останавливает_на_следующей_проверке(monkeypatch):
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    итог = []
    checks.run_checks([ЗАДАЧА, ЗАДАЧА, ЗАДАЧА], итог.append,
                      should_cancel=lambda: len(итог) >= 2)
    assert len(итог) == 2


def test_каждая_проверка_отдаётся_сразу_а_не_пачкой(monkeypatch):
    """Колбэк зовётся до того, как посчитана последняя задача."""
    видел = []

    def медленный_выбор(f, a, c):
        time.sleep(0.05)
        return {"index": 1, "logprob": -0.01}

    monkeypatch.setattr(checks.client, "choose", медленный_выбор)
    checks.run_checks([ЗАДАЧА, ЗАДАЧА], lambda one: видел.append(time.time()))
    assert len(видел) == 2 and видел[1] - видел[0] >= 0.04


def test_форма_не_ждёт_проверку(monkeypatch):
    """Ответ анализа уходит до конца проверок и не дороже разбора без них.

    Абсолютного порога тут быть не может: секунду с лишним занимает сам
    разбор текста. Сравниваем с тем же разбором при выключенном слое.
    """
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА] * 3)

    def медленный_выбор(f, a, c):
        time.sleep(1.0)
        return {"index": 1, "logprob": -0.01}

    monkeypatch.setattr(checks.client, "choose", медленный_выбор)
    текст = "Заявление о включении в реестр требований кредиторов."
    t0 = time.time()
    разобрать(текст, llm=False)
    без_слоя = time.time() - t0
    t0 = time.time()
    ответ = разобрать(текст)
    со_слоем = time.time() - t0
    assert ответ["success"] is True and ответ.get("llmCheckJobId")
    assert со_слоем < без_слоя + 0.5
    # Ответ ушёл, пока проверки ещё идут: три штуки по секунде не успели.
    assert состояние(ответ["llmCheckJobId"])["checksDone"] < 3


def test_результаты_растут_по_одному(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА] * 3)
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    итог = дождаться(поставить())
    assert итог["status"] == "done"
    assert итог["checksTotal"] == 3 and итог["checksDone"] == 3
    assert [r["value"] for r in итог["results"]] == ["100", "100", "100"]


def test_пустой_список_задач_закрывает_задачу(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [])
    итог = дождаться(поставить())
    assert итог["status"] == "done" and итог["results"] == []


def test_отмена_через_ручку(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА] * 20)

    def медленный_выбор(f, a, c):
        time.sleep(0.1)
        return {"index": 1, "logprob": -0.01}

    monkeypatch.setattr(checks.client, "choose", медленный_выбор)
    job_id = поставить()
    assert asyncio.run(llm_api.cancel_checks(job_id))["cancelled"] is True
    итог = дождаться(job_id)
    assert итог["status"] == "cancelled" and итог["checksDone"] < 20


def test_падение_проверки_не_ломает_задачу(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА])

    def падает(f, a, c):
        raise RuntimeError("сервер ответил ерундой")

    monkeypatch.setattr(checks.client, "choose", падает)
    итог = дождаться(поставить())
    assert итог["status"] == "error" and итог["error"]


def test_выключенный_слой_не_ставит_задачу(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА])
    ответ = разобрать("Заявление о включении в реестр.", llm=False)
    assert ответ["success"] is True
    assert "llmCheckJobId" not in ответ
    assert llm_api._CHECKS == {}


def test_нет_модели_анализ_не_страдает(monkeypatch):
    monkeypatch.setattr(llm_server, "available", lambda: False)
    ответ = разобрать("Заявление о включении в реестр.")
    assert ответ["success"] is True and "llmCheckJobId" not in ответ
    with pytest.raises(HTTPException) as сбой:
        поставить()
    assert сбой.value.status_code == 503


def test_пустой_текст_задачу_не_ставит():
    assert llm_api.start_checks({"rawText": "   "}) is None
    assert llm_api.start_checks(None) is None
    with pytest.raises(HTTPException) as сбой:
        поставить("   ")
    assert сбой.value.status_code == 400


def test_неизвестная_задача_это_404():
    for вызов in (llm_api.checks_status, llm_api.cancel_checks):
        with pytest.raises(HTTPException) as сбой:
            asyncio.run(вызов("нет-такой"))
        assert сбой.value.status_code == 404


def test_старые_завершённые_задачи_вычищаются(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [])
    for _ in range(llm_api._MAX_JOBS + 4):
        дождаться(llm_api.start_checks({"rawText": "текст"}))
    assert len(llm_api._CHECKS) <= llm_api._MAX_JOBS + 1


def test_непрогретый_сервер_поднимается_до_прогона(monkeypatch):
    """Первый документ после запуска иначе терял все проверки молча."""
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА])
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    monkeypatch.setattr(llm_server, "healthy", lambda *a, **k: False)
    поднимали = []
    monkeypatch.setattr(llm_server, "start", lambda *a, **k: (поднимали.append(1),
                                                              {"ok": True})[1])
    итог = дождаться(поставить())
    assert поднимали and итог["status"] == "done"
    assert итог["checksDone"] == 1


def test_сервер_не_поднялся_задача_с_ошибкой(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА])
    monkeypatch.setattr(llm_server, "healthy", lambda *a, **k: False)
    monkeypatch.setattr(llm_server, "start",
                        lambda *a, **k: {"ok": False, "reason": "нет модели"})
    итог = дождаться(поставить())
    assert итог["status"] == "error" and итог["error"] == "нет модели"


def test_без_задач_сервер_не_поднимаем(monkeypatch):
    """Пустой список задач не повод тащить с диска гигабайты весов."""
    monkeypatch.setattr(checks, "build_tasks", lambda result: [])
    monkeypatch.setattr(llm_server, "healthy", lambda *a, **k: False)

    def нельзя(*a, **k):
        raise AssertionError("подъёма быть не должно")

    monkeypatch.setattr(llm_server, "start", нельзя)
    assert дождаться(поставить())["status"] == "done"


def test_отключённый_слой_задач_не_ставит(monkeypatch):
    """Машина уже показала, что не справляется: новых задач не создаём."""
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА])
    llm_budget.disable("на этой машине слой отключён")
    try:
        ответ = разобрать("Заявление о включении в реестр.")
        assert "llmCheckJobId" not in ответ
        assert llm_api.start_checks({"rawText": "текст"}) is None
    finally:
        llm_budget.reset()


def test_причина_остановки_видна_в_состоянии(monkeypatch):
    monkeypatch.setattr(checks, "build_tasks", lambda result: [ЗАДАЧА] * 3)
    monkeypatch.setattr(checks.client, "choose",
                        lambda f, a, c: {"index": 1, "logprob": -0.01})
    часы = {"t": 0.0}
    monkeypatch.setattr(checks.time, "monotonic",
                        lambda: часы.update(t=часы["t"] + 40) or часы["t"])
    итог = дождаться(поставить())
    assert итог["status"] == "done"
    assert итог["stopped"]
    assert итог["checksDone"] < 3
