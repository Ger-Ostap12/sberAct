"""Журнал правок: что разбор дал, что юрист поправил, как он поступил с пометками.

Файл нужен для одной задачи — понять, где разбор ошибается на практике и
приносят ли пометки пользу. Поэтому пишем ТОЛЬКО то, что заполняет программа;
поля, которые юрист всегда заполняет руками (даты заседания, выбор актов),
о качестве разбора ничего не говорят.

ВАЖНО: файл содержит персональные данные (ФИО, ИНН, адреса). Он живёт только
на машине юриста, наружу не уходит никогда — ни в телеметрию, ни в облако.
"""
import io
import threading
from datetime import datetime

import paths

# Разделитель табуляцией: читается и глазами, и Excel, и не ломается на
# значениях с запятыми и точками с запятой (адреса).
SEP = "\t"
COLUMNS = ("время", "документ", "поле", "метка", "разбор", "итог", "источник",
           "событие")
_LOCK = threading.Lock()


def path():
    """Файл журнала. Рядом с данными приложения, а не в папке установки."""
    каталог = paths.data_root() / "journal"
    каталог.mkdir(parents=True, exist_ok=True)
    return каталог / "edits.txt"


def _clean(value) -> str:
    """Значение в одну строку: перевод строки и табуляция ломают разбивку."""
    if value in (None, False):
        return ""
    if value is True:
        return "да"
    return " ".join(str(value).split())


def line(row: dict) -> str:
    """Одна строка журнала из записи формы."""
    row = row or {}
    время = _clean(row.get("time")) or datetime.now().isoformat(timespec="seconds")
    поля = (время, row.get("document"), row.get("field"), row.get("label"),
            row.get("parsed"), row.get("final"), row.get("source"),
            row.get("event"))
    return SEP.join(_clean(значение) for значение in поля)


def append(rows) -> int:
    """Дописать строки в конец. Возвращает, сколько записано.

    Заголовок пишется один раз при создании файла: он нужен Excel, но повторять
    его при каждой генерации значило бы мусорить в середине таблицы.
    """
    строки = [line(row) for row in (rows or []) if row]
    if not строки:
        return 0
    файл = path()
    with _LOCK:
        новый = not файл.exists() or файл.stat().st_size == 0
        with io.open(файл, "a", encoding="utf-8", newline="\n") as f:
            if новый:
                f.write(SEP.join(COLUMNS) + "\n")
            f.write("\n".join(строки) + "\n")
    return len(строки)


def read_text() -> str:
    """Весь журнал как текст. Нет файла — пустая строка, а не ошибка."""
    файл = path()
    if not файл.exists():
        return ""
    with io.open(файл, encoding="utf-8") as f:
        return f.read()
