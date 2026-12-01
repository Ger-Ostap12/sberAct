"""Журнал без персональных данных: ФИО, реквизиты и тело заявления скрыты."""
import logging
import os
import sys

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
if APP not in sys.path:
    sys.path.insert(0, APP)

import log_safety  # noqa: E402

ФИО = "Ароян Ваче Рушани"
ИНН = "616504761875"


def test_фио_скрывается():
    assert ФИО not in log_safety.redact("Должник %s" % ФИО)


def test_длинный_номер_скрывается():
    assert ИНН not in log_safety.redact("ИНН %s" % ИНН)


def test_строка_с_полем_скрывается_целиком():
    assert log_safety.redact("debtorName: Иванов") == log_safety.HIDDEN_PAYLOAD


def test_имя_пользователя_в_пути_скрывается():
    почищено = log_safety.redact(r"C:\Users\ivanov\AppData\file.docx")
    assert "ivanov" not in почищено


def test_короткие_числа_остаются():
    # Счётчики и номера маркеров нужны для разбора отказов.
    assert log_safety.redact("Заменяем 42 полей") == "Заменяем 42 полей"


def test_фильтр_чистит_запись_журнала(caplog):
    журнал = logging.getLogger("проверка.чистки")
    обработчик = logging.StreamHandler()
    обработчик.addFilter(log_safety.RedactFilter())
    журнал.addHandler(обработчик)
    журнал.propagate = True
    try:
        with caplog.at_level(logging.INFO):
            # Фильтр висит на ОБРАБОТЧИКЕ: запись правится до вывода.
            запись = logging.LogRecord(
                "проверка.чистки", logging.INFO, "", 0, "Должник %s, ИНН %s", (ФИО, ИНН), None
            )
            log_safety.RedactFilter().filter(запись)
            assert ФИО not in запись.getMessage()
            assert ИНН not in запись.getMessage()
    finally:
        журнал.removeHandler(обработчик)


def test_установка_вешает_фильтр_один_раз():
    журнал = logging.getLogger("проверка.установки")
    журнал.addHandler(logging.StreamHandler())
    log_safety.install(журнал)
    log_safety.install(журнал)
    фильтры = [f for f in журнал.handlers[0].filters if isinstance(f, log_safety.RedactFilter)]
    assert len(фильтры) == 1


def test_бэкенд_чистит_журнал_целиком(caplog):
    import main  # noqa: F401

    # Обработчик caplog добавлен ПОСЛЕ старта бэкенда: чистка на уровне записи
    # его тоже накрывает, иначе фильтр на обработчиках дал бы утечку.
    журнал = logging.getLogger("проверка.бэкенда")
    with caplog.at_level(logging.INFO):
        журнал.info("Должник %s, ИНН %s", ФИО, ИНН)
    текст = caplog.text
    assert ФИО not in текст
    assert ИНН not in текст


def test_идентификатор_запроса_не_калечится():
    # В hex-идентификаторе встречается длинная цифровая часть; если чистка
    # примет её за реквизит, строку журнала нечем будет связать с отчётом.
    идентификатор = "58636651e2494981914ca2ed70b5a578"
    assert идентификатор in log_safety.redact("request_id=" + идентификатор + " status=200")


def test_двадцатизначный_счёт_скрывается():
    # Расчётный счёт — ровно 20 цифр, прежний предел 19 его пропускал.
    assert "40702810500000000123" not in log_safety.redact("счёт 40702810500000000123")
