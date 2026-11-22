"""Сверка реквизита стороны с записью этой стороны в документе."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Tuple

import field_contract
from role_assignment import assign_all_in_blocks, best_by_role, role_field_name
from value_scanners import scan_all, valid_only

# Типы с контрольной суммой: случайно совпасть такое число не может, поэтому
# сверка по форме здесь не гадание. Деньги и даты не сверяются — их роль
# задаёт формула расчёта, а не форма.
KINDS: Tuple[str, ...] = ("inn", "ogrn", "ogrnip", "snils", "kpp")

SOURCE_PARTY_BLOCK = field_contract.SOURCE_PARTY_BLOCK
MISMATCH = "в записи стороны стоит другой реквизит: {}"


def _digits(value: Any) -> str:
    return re.sub(r"\D", "", str(value or ""))


def _matches(prod: str, found: str) -> bool:
    """Поле бывает списком («644986285759, 644122681613») — сверяем по частям."""
    target = _digits(found)
    if not target:
        return False
    if _digits(prod) == target:
        return True
    return any(_digits(part) == target for part in re.split(r"[,;]", prod))


def check_party_requisites(fields: Dict[str, Any], text: str,
                           provenance: Dict[str, str]) -> List[field_contract.Issue]:
    """Претензии к реквизитам, разошедшимся с записью своей стороны.

    Совпадение записывается как источник значения: контрольная сумма говорит
    «число правильной формы», а запись стороны — «число принадлежит этой
    стороне». Значение разбора не подменяется ни в одном случае.
    """
    if not text:
        return []
    found = valid_only(scan_all(text, kinds=KINDS))
    best = best_by_role(assign_all_in_blocks(text, found))
    issues: List[field_contract.Issue] = []
    for (role, kind), assigned in best.items():
        field = role_field_name(role, kind)
        prod = str(fields.get(field) or "").strip()
        if not prod:
            continue
        if _matches(prod, assigned.found.value):
            # Справочник не перебиваем: он старше документа. «Из текста» —
            # перебиваем, запись стороны говорит больше про то же значение.
            if provenance.get(field) in (None, field_contract.SOURCE_DOCUMENT):
                provenance[field] = SOURCE_PARTY_BLOCK
        else:
            issues.append(field_contract.Issue(
                field, MISMATCH.format(assigned.found.value), prod, cleared=False))
    return issues
