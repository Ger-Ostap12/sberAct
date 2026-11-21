# -*- coding: utf-8 -*-
"""Устойчивость разбора к ФОРМЕ документа (мутационный тест).

Портит оформление заявления, не трогая смысл, и требует, чтобы извлечённые данные
не изменились. Отвечает на вопрос «как разбор сработает на заявлении банка,
которого нет в корпусе»: чужой банк отличается от нашего корпуса в первую очередь
типографикой, а не содержанием.

Подвыборка — 12 документов `Заявления/НОвая конвертация` (юридически корректный
набор, подтверждён Андреем), по одному на форму: ликвидация, умерший (нативный и
OCR), отсутствующий, коллекторы, ФНС, самобанкрот, инициирование ЮЛ и ИП, РТК,
ВТБ («метки стопкой»). Полный прогон корпуса — tests/measure_format_robustness.py.

KNOWN_BRITTLE — базовая линия на 2026-07-17. Тест зелёный, пока хрупкость не
выросла: новая пара «файл × мутация» роняет тест сразу. Починка фиксируется
обратным способом — известная пара, которая перестала ломаться, тоже роняет тест
с требованием убрать её из списка (иначе список гниёт и перестаёт что-либо значить).
"""
import logging
import os
import re
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))
sys.path.insert(0, os.path.join(_THIS, "golden"))
sys.path.insert(0, _THIS)

from _mutations import MUTATIONS, diff_fields, significant_result  # noqa: E402
from _snapshot import CORPUS_DIR  # noqa: E402
from document_analyzer import DocumentAnalyzer  # noqa: E402

# По одному документу на форму заявления — расширять при появлении новой формы.
#
# ⚠️ Заявл_Ликвидир_Оргтехника.docx снят Андреем 11.10.2026 вместе с файлом.
# Это был ЕДИНСТВЕННЫЙ документ корпуса со статусом «ликвидируемый»
# (debtorStatusHint == "liquidation"). Перемерено 12.10.2026 прогоном
# analyze по всем 67: статусов ровно два, оба deceased. ⚠️ По СНИМКУ это
# мерить НЕЛЬЗЯ: debtorStatusHint не входит в _TOP_FIELDS снимка. Значит мутационная ось вёрстки для этой формы ОСТАЛАСЬ БЕЗ
# примера: вернётся документ с ликвидатором — вписать его сюда. Сама фича
# ликвидации защищена синтетикой (tests/test_liquidator.py, 71 тест).
SAMPLE = [
    "НОвая конвертация/Умерший ким клим.docx",
    "НОвая конвертация/умерший сос.docx",
    "НОвая конвертация/коллекторы пришли включаться.docx",
    "НОвая конвертация/ФНС/Заявление РТК Богачева.docx",
    "НОвая конвертация/Самобанкрот/Заявление РФЛ1.docx",
    "НОвая конвертация/Самобанкрот/Заявление на банкротство Медведев М.Ю.docx",
    "НОвая конвертация/Остальные/Заявление о признании должника банкротом  АО  КОНЦЕРН  САРМАТ   (ИНН- 6123010803).docx",
    "НОвая конвертация/Остальные/Заявление о признании должника банкротом ИП БАЗОВ ГЕОРГИЙ НИКОЛАЕВИЧ (ИНН- 616506698400).docx",
    "НОвая конвертация/Остальные/main_Заявление о включении в РТК - 2 л.docx",
    "НОвая конвертация/Остальные/Заявление о включении требований Банка ВТБ (ПАО) в реестр требований кредиторов должника 3л.docx",
]

# Пары «документ × мутация», ломающиеся сейчас; список работает в обе стороны.
# date_slash: дата стоит отдельным значением, рядом нет датного слова, и от
# номера договора её не отличить — нужен слой «значения сначала».
KNOWN_BRITTLE = {
    ("НОвая конвертация/Умерший ким клим.docx", "date_slash"),  # deathDate
    ("НОвая конвертация/коллекторы пришли включаться.docx", "date_slash"),  # contractDate, priorDecisionDate
    ("НОвая конвертация/Остальные/Заявление о признании должника банкротом ИП БАЗОВ ГЕОРГИЙ НИКОЛАЕВИЧ (ИНН- 616506698400).docx", "date_slash"),  # contractDate
    ("НОвая конвертация/Остальные/main_Заявление о включении в РТК - 2 л.docx", "date_slash"),  # priorCourtName, priorDecisionDate
}

_analyzer = DocumentAnalyzer()
_base_cache = {}

_QUOTE_CHARS = re.compile(r"[«»“”„‟‘’\"']")


def _canon_quotes(flat: dict) -> dict:
    """Все виды кавычек к одному символу — для сверки по оси «quotes»."""
    return {k: _QUOTE_CHARS.sub('"', v) for k, v in flat.items()}


def _baseline(rel: str):
    """Разбор исходника (кешируется: analyze ~0.7 с, а мутаций на файл шесть)."""
    if rel not in _base_cache:
        path = os.path.join(CORPUS_DIR, rel)
        if not os.path.exists(path):
            pytest.skip(f"нет файла корпуса: {rel}")
        text = _analyzer.extract_text(path)
        _base_cache[rel] = (text, significant_result(_analyzer.analyze_from_text(text, 2)))
    return _base_cache[rel]


@pytest.mark.parametrize("rel", SAMPLE, ids=lambda p: os.path.basename(p)[:40])
@pytest.mark.parametrize("mutation", [m[0] for m in MUTATIONS])
def test_result_survives_cosmetic_mutation(rel: str, mutation: str):
    """Косметика не должна менять извлечённые данные."""
    text, base = _baseline(rel)
    mutate = dict(MUTATIONS)[mutation]
    mutated_text = mutate(text)
    if mutated_text == text:
        pytest.skip("мутация неприменима к этому документу")

    known = (rel, mutation) in KNOWN_BRITTLE
    mutated = significant_result(_analyzer.analyze_from_text(mutated_text, 2))
    if mutation == "quotes":
        # Мутация переписывает САМ СИМВОЛ кавычки, в том числе внутри законных
        # значений: адрес «Автомагистраль «Дон», 9 км» отличается до и после
        # ровно этим — и разбор тут ни при чём. Сверяем поля с приведёнными
        # кавычками, иначе тест ловит собственную мутацию, а не хрупкость.
        # Настоящая хрупкость переживает приведение: там паттерн использует
        # кавычку как ГРАНИЦУ значения, и меняется длина, а не только символ.
        base, mutated = _canon_quotes(base), _canon_quotes(mutated)
    changed = diff_fields(base, mutated, mutation)

    if known:
        assert changed, (
            f"Хрупкость «{mutation}» на {rel} ИСЧЕЗЛА — похоже, починено. "
            f"Убери пару из KNOWN_BRITTLE, иначе список перестанет отражать реальность."
        )
    else:
        assert not changed, (
            f"НОВАЯ хрупкость к формату: мутация «{mutation}» изменила поля {changed} "
            f"на {rel}. Документ не изменился по смыслу — значит, разбор зацепился "
            f"за типографику."
        )
