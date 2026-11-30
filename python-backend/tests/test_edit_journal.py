"""Журнал правок: строки, дозапись, выгрузка. Файл локальный и с ПДн."""
import asyncio
import io
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

import edit_journal  # noqa: E402
import paths  # noqa: E402


@pytest.fixture(autouse=True)
def свой_каталог(tmp_path, monkeypatch):
    """Пишем в свой каталог: тест не должен трогать журнал юриста."""
    monkeypatch.setattr(paths, "data_root", lambda: tmp_path)
    return tmp_path


СТРОКА = {"time": "2026-11-30T10:00:00", "document": "заявление.docx",
          "field": "debtors[0].name", "label": "Должник",
          "parsed": "Иванов Иван Иванович", "final": "Иванов Иван Иванович",
          "source": "разбор", "event": ""}


def test_строка_разделена_табуляцией():
    поля = edit_journal.line(СТРОКА).split(edit_journal.SEP)
    assert len(поля) == len(edit_journal.COLUMNS)
    assert поля[2] == "debtors[0].name"


def test_переводы_строк_в_значении_не_ломают_разбивку():
    строка = edit_journal.line(dict(СТРОКА, parsed="Ростов-на-Дону,\nул. Мира\t1"))
    assert строка.count(edit_journal.SEP) == len(edit_journal.COLUMNS) - 1


def test_время_проставляется_само():
    строка = edit_journal.line(dict(СТРОКА, time=None))
    assert строка.split(edit_journal.SEP)[0].startswith("20")


def test_заголовок_пишется_один_раз():
    edit_journal.append([СТРОКА])
    edit_journal.append([СТРОКА])
    текст = edit_journal.read_text().strip().split("\n")
    assert текст[0].startswith("время")
    assert len(текст) == 3


def test_дозапись_не_затирает_прошлое():
    edit_journal.append([dict(СТРОКА, field="первое")])
    edit_journal.append([dict(СТРОКА, field="второе")])
    текст = edit_journal.read_text()
    assert "первое" in текст and "второе" in текст


def test_пустой_список_файла_не_создаёт(свой_каталог):
    assert edit_journal.append([]) == 0
    assert edit_journal.read_text() == ""


def test_журнал_лежит_рядом_с_данными_а_не_в_установке(свой_каталог):
    assert edit_journal.path().parent.parent == свой_каталог


def test_ручка_пишет_и_отдаёт_текст(monkeypatch):
    sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))
    from api.routers import journal as журнал_ручки  # noqa: E402

    monkeypatch.setattr(журнал_ручки.edit_journal, "path", edit_journal.path)
    ответ = asyncio.run(журнал_ручки.journal_append(журнал_ручки.JournalRows(rows=[СТРОКА])))
    assert ответ["written"] == 1
    выгрузка = asyncio.run(журнал_ручки.journal_text())
    assert "Иванов Иван Иванович" in выгрузка.body.decode("utf-8")


def test_файл_читается_как_таблица(свой_каталог):
    edit_journal.append([СТРОКА, dict(СТРОКА, field="courtName", label="Суд")])
    with io.open(edit_journal.path(), encoding="utf-8") as f:
        строки = [s.rstrip("\n") for s in f if s.strip()]
    ширина = {len(s.split(edit_journal.SEP)) for s in строки}
    assert ширина == {len(edit_journal.COLUMNS)}
