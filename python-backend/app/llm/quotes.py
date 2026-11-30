"""Цитата документа вокруг значения: чем юрист решает спор двух вариантов.

Спор «чьё это значение» решает не кнопка, а текст заявления рядом со
значением. Поэтому к каждому исходу прикладывается короткое окружение обоих
значений — разбора и проверки.
"""
import re

# Знаков слева и справа от значения. Больше — цитата перестаёт читаться с
# одного взгляда, меньше — не видно, к кому значение относится.
MARGIN = 90
ELLIPSIS = "…"


def _loose(value: str) -> re.Pattern:
    """Поиск значения без оглядки на пробелы и регистр: в поле формы запись
    бывает иной, чем в документе («49 962,03» против «49 962,03»)."""
    части = [re.escape(часть) for часть in str(value).split()]
    return re.compile(r"\s+".join(части), re.IGNORECASE)


def around(fragment: str, value) -> str:
    """Цитата вокруг значения или пустая строка, если его во фрагменте нет."""
    if not fragment or value in (None, ""):
        return ""
    место = _loose(value).search(fragment)
    if место is None:
        return ""
    left = max(0, место.start() - MARGIN)
    right = min(len(fragment), место.end() + MARGIN)
    цитата = fragment[left:right].strip()
    if left > 0:
        цитата = ELLIPSIS + цитата
    if right < len(fragment):
        цитата = цитата + ELLIPSIS
    return цитата


def both(fragment: str, parsed, model, kind: str = "") -> dict:
    """Цитаты для обоих значений. Одинаковые цитаты не дублируем: когда оба
    значения в одном предложении, второй раз показывать то же самое незачем."""
    своя = around(fragment, parsed)
    чужая = around(fragment, model)
    if чужая and чужая == своя:
        чужая = ""
    return {"parsed": своя, "model": чужая}
