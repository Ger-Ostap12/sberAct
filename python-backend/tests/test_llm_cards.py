"""Карточки правил: без карточки поле не отдаётся, кандидаты из окна значения."""
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import cards, checks  # noqa: E402

АБЗАЦ = ("Должником нарушены условия кредитного договора в части возврата суммы "
         "задолженности в общем размере 75 445,80 руб., из которых: 49 962,03 руб. – "
         "просроченный основной долг; 22 740,77 руб. – просроченные проценты; "
         "2 743,00 руб. – пени.")


def разбор(fields, text=АБЗАЦ):
    return {"fields": fields, "rawText": text}


def задача(поле, fields, text=АБЗАЦ):
    task = checks.task_for(cards.CARDS_BY_FIELD[поле], fields.get(поле), text)
    return task


def test_поле_без_карточки_не_отдаётся():
    задачи = checks.collect_tasks(разбор({"debtorPhone": "+79281234567",
                                          "creditorInn": "7707083893"}))
    assert задачи == []


def test_поле_без_значения_задачи_не_даёт():
    assert задача("principalDebt", {"principalDebt": ""}) is None
    assert задача("principalDebt", {}) is None


def test_нуль_задачи_не_даёт():
    """Нуль значит, что документ такой суммы не называл."""
    assert задача("penalties", {"penalties": "0,00"}) is None


def test_посчитанного_значения_в_тексте_нет_задачи_нет():
    assert задача("principalDebt", {"principalDebt": "1 234 567,89"}) is None


def test_кандидаты_содержат_значение_разбора():
    task = задача("principalDebt", {"principalDebt": "49 962,03"})
    assert "49 962,03" in " ".join(task["candidates"])
    assert task["ask"] == cards.CARDS_BY_FIELD["principalDebt"].ask
    assert task["field"] == "principalDebt"


def test_кандидаты_это_все_суммы_абзаца():
    task = задача("principalDebt", {"principalDebt": "49 962,03"})
    assert len(task["candidates"]) == 4


def test_повтор_суммы_в_другой_записи_не_удваивает_кандидата():
    текст = ("Задолженность по кредитному договору составляет 1 000,00 руб., "
             "а именно основной долг 1000.00 руб. по состоянию на дату заявления, "
             "что подтверждается расчётом задолженности и выпиской по счёту.")
    фрагмент = cards.fragment_at(текст, 50, 60, "money", 2)
    assert len(checks._candidates(фрагмент, "money")) == 1
    # Одно значение на весь абзац — выбора нет, и вопрос не задаётся.
    assert задача("principalDebt", {"principalDebt": "1 000,00"}, текст) is None


def test_предел_кандидатов_соблюдается():
    суммы = " ".join("%d 000,00 руб." % i for i in range(1, 10))
    текст = ("Основной долг и прочие суммы задолженности по кредитному договору: "
             + суммы + " по состоянию на дату подачи заявления кредитором.")
    task = задача("principalDebt", {"principalDebt": "9 000,00"}, текст)
    assert len(task["candidates"]) == cards.CARDS_BY_FIELD["principalDebt"].limit


def test_значение_разбора_остаётся_даже_за_пределом():
    """Иначе модель не может согласиться с разбором, а это и есть смысл проверки."""
    суммы = " ".join("%d 000,00 руб." % i for i in range(1, 10))
    текст = ("Основной долг и прочие суммы задолженности по кредитному договору: "
             + суммы + " по состоянию на дату подачи заявления кредитором.")
    task = задача("principalDebt", {"principalDebt": "9 000,00"}, текст)
    assert "9 000,00" in " ".join(task["candidates"])


def test_окно_не_вылезает_за_абзац():
    чужой = ("Кредитор также просит взыскать судебные расходы в размере 99 999,99 руб., "
             "понесённые при подаче настоящего заявления в арбитражный суд области.")
    task = задача("principalDebt", {"principalDebt": "49 962,03"}, АБЗАЦ + "\n" + чужой)
    assert "99 999,99" not in " ".join(task["candidates"])


def test_короткая_ячейка_дополняется_соседями():
    """В ячейке таблицы нет ни других сумм, ни формулировки для выбора."""
    текст = "Основной долг\n49 962,03 руб.\nПроценты 22 740,77 руб."
    task = задача("principalDebt", {"principalDebt": "49 962,03"}, текст)
    assert task is not None
    assert "основной долг" in task["fragment"].lower()


def test_абзац_без_метки_поля_задачи_не_даёт():
    текст = ("Кредитор перечислил заёмщику денежные средства в сумме 49 962,03 руб. "
             "по платёжному поручению, что подтверждается выпиской по счёту заёмщика.")
    assert задача("principalDebt", {"principalDebt": "49 962,03"}, текст) is None


def test_неустойка_и_штраф_не_путаются():
    текст = ("Задолженность включает неустойку в размере 2 743,00 руб. и штраф "
             "в размере 500,00 руб. по условиям кредитного договора с заёмщиком.")
    штраф = задача("penalties", {"penalties": "500,00"}, текст)
    неустойка = задача("forfeit", {"forfeit": "2 743,00"}, текст)
    assert штраф is not None and неустойка is not None
    assert "неустойк" in неустойка["ask"].lower() and "штраф" in штраф["ask"].lower()


def test_фрагмент_обрезается_по_потолку():
    длинный = ("Задолженность по кредитному договору составляет 75 445,80 руб., "
               "в том числе основной долг 49 962,03 руб. "
               + "прочий текст заявления " * 200)
    task = задача("totalDebt", {"totalDebt": "75 445,80"}, длинный)
    assert len(task["fragment"]) <= cards.FRAGMENT_CAP


def test_сбор_идёт_по_всем_карточкам_и_через_очередь():
    fields = {"totalDebt": "75 445,80", "principalDebt": "49 962,03",
              "interest": "22 740,77", "forfeit": "2 743,00", "debtorPhone": "+7"}
    пометка = {"fieldIssues": [{"field": "forfeit", "reason": "не сходится с итогом"}]}
    задачи = checks.build_tasks(dict(разбор(fields), **пометка))
    assert {t["field"] for t in задачи} == {"totalDebt", "principalDebt",
                                            "interest", "forfeit"}
    assert задачи[0]["field"] == "forfeit"
    assert all(t["candidates"] for t in задачи)


def test_пары_значение_подпись_разворачиваются():
    """Модель относит подпись к следующему значению: 8 документов из 29 по
    процентам, уверенность при этом полная. Поэтому подпись ставим вперёд."""
    фрагмент = ("- 295330.43 руб. – просроченный основной долг - 133912.85 руб. – "
                "просроченные проценты - 1587.49 руб. – неустойка")
    развёрнуто = cards.label_first(фрагмент)
    assert развёрнуто.index("просроченный основной долг") < развёрнуто.index("295330.43")
    assert развёрнуто.index("просроченные проценты") < развёрнуто.index("133912.85")


def test_список_через_точку_с_запятой_тоже_разворачивается():
    фрагмент = ("из которых: 49 962,03 руб. – просроченный основной долг; "
                "22 740,77 руб. – просроченные проценты; 2 743,00 руб. – пени;")
    развёрнуто = cards.label_first(фрагмент)
    assert развёрнуто.index("просроченные проценты") < развёрнуто.index("22 740,77")


def test_проза_с_тире_не_переставляется():
    """Одна пара — это не перечисление, а обычная фраза."""
    фраза = "Задолженность в размере 20 854,44 руб. по состоянию на 29.01.2026 - долг"
    assert cards.label_first(фраза) == фраза


def test_разворот_не_меняет_набор_кандидатов():
    task = задача("interest", {"interest": "22 740,77"})
    assert len(task["candidates"]) == 4
    assert "22 740,77" in " ".join(task["candidates"])


def test_карточка_есть_на_каждое_объявленное_поле():
    assert set(cards.CARDS_BY_FIELD) == {
        "principalDebt", "interest", "forfeit", "penalties", "totalDebt",
        "stateDuty", "representativeName", "courtAddress"}
    assert set(cards.CARDS_BY_ITEM) == {
        "debtors.inn", "debtors.snils", "debtors.birthDate", "debtors.name",
        "debtors.address", "thirdParties.name", "thirdParties.inn",
        "thirdParties.address", "mortgageProperties.cadastralNumber",
        "mortgageProperties.address", "mortgageProperties.value",
        "mortgageProperties.startingPrice", "obligations.contractDate"}


def test_не_прошедшие_замер_поля_выключены():
    """Пункт 7.11: что замер не подтвердил, модели не отдаётся.

    ИНН и СНИЛС должника — 11 ложных расхождений из 25 (модель показывает на
    ИНН банка); суммы предмета ипотеки — ложные расхождения и крошечная
    выборка; остальное замерить нечем, подписи в ожиданиях нет.
    """
    выключены = {k for k, c in cards.CARDS_BY_ITEM.items() if not c.enabled}
    assert выключены == {
        "debtors.inn", "debtors.snils", "thirdParties.name", "thirdParties.inn",
        "thirdParties.address", "mortgageProperties.cadastralNumber",
        "mortgageProperties.address", "mortgageProperties.value",
        "mortgageProperties.startingPrice"}
    assert cards.CARDS_BY_FIELD["courtAddress"].enabled is False


def test_выключенное_поле_модели_не_отдаётся():
    """Штрафы без замера: в ожиданиях подписи «Штраф» нет ни разу."""
    assert cards.CARDS_BY_FIELD["penalties"].enabled is False
    текст = ("Задолженность включает штраф в размере 500,00 руб. и неустойку "
             "2 743,00 руб. по условиям кредитного договора с заёмщиком.")
    задачи = checks.collect_tasks({"fields": {"penalties": "500,00"}, "rawText": текст})
    assert [t["field"] for t in задачи] == []


def test_выключенное_поле_всё_равно_можно_замерить():
    """Инструмент замера работает мимо гейта — иначе поле не включить никогда."""
    текст = ("Задолженность включает штраф в размере 500,00 руб. и пени "
             "2 743,00 руб. по договору займа, заключённому с заёмщиком.")
    task = checks.task_for(cards.CARDS_BY_FIELD["penalties"], "500,00", текст)
    assert task is not None and task["field"] == "penalties"


def test_включены_ровно_замеренные_поля():
    """Замеры 7.9 и 7.11 с правдой из ожиданий: ноль неверных подтверждений и
    ноль ложных расхождений по этим полям."""
    включены = {(c.array, c.field) for c in cards.CARDS if c.enabled}
    assert включены == {
        ("", "principalDebt"), ("", "interest"), ("", "forfeit"),
        ("", "totalDebt"), ("", "stateDuty"), ("", "representativeName"),
        ("debtors", "name"), ("debtors", "address"), ("debtors", "birthDate"),
        ("obligations", "contractDate")}
    # Карточка массива проверяется только первой записью: замер шёл по ней.
    assert all(c.items == 1 for c in cards.CARDS if c.array)
