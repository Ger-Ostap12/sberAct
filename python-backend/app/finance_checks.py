"""Перекрёстные проверки результата разбора: суммы, даты, стороны.

Слои извлечения не видят друг друга, и согласованность полей никто не проверял.
Сначала объявленный документом итог, он старше вычисленного по телу; затем
проверки, которые только помечают поле, не меняя значения.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from field_contract import Issue

# Обороты, которыми документ называет общий размер требования.
# Единица обязательна: иначе «с суммой требований 1 млрд рублей» даёт «1,00».
_CURRENCY = r"(?=\s*(?:руб|₽|р\.))"
_DECLARED_RES = tuple(
    rx + _CURRENCY for rx in (
        r"в\s+общем\s+размере\s+(\d[\d\s  ]*(?:[.,]\d{1,2})?)",
        r"общ\w*\s+сумм\w*\s+(?:требован\w*|задолженност\w*)[^\n]{0,80}?"
        r"(?:в\s*размере|на\s+сумму|:)\s*(\d[\d\s  ]*(?:[.,]\d{1,2})?)",
        r"(?:сумм\w*|размер\w*)\s+требован\w*\s*:?\s*(\d[\d\s  ]*(?:[.,]\d{1,2})?)",
    )
)

# Слагаемые долга и пошлины, которые документ иногда включает в объявленный итог.
_PART_FIELDS = ("principalDebt", "interest", "forfeit", "penalties")
_DUTY_FIELDS = ("loanStateDuty17", "penalty0071")
_TOLERANCE = 1.5

DECLARED_SOURCE_REASON = "итог взят из объявленного в документе размера требования"
TOTAL_MISMATCH_REASON = "итог расходится с объявленным в документе размером требования"
PARTS_MISMATCH_REASON = "итог не равен сумме своих частей"
BREAKDOWN_MISMATCH_REASON = "разбивка не складывается в значение поля"
CARDS_MISMATCH_REASON = "сумма по договорам не равна итогу"
LUMPED_PRINCIPAL_REASON = "основной долг назван вместе с процентами — проверьте разбивку"

# «Основной долг (кредит, проценты)»: сумма с процентами внутри, проценты
# пусты, арифметика сходится. Только подпись в скобках — в прозе этот оборот
# означает неустойку.
_LUMPED_PRINCIPAL_RE = re.compile(
    r"основн\w*\s+долг\w*\s*\([^)]{0,40}процент[^)]{0,40}\)", re.IGNORECASE)
DEBT_AMOUNT_REASON = "сумма долга расходится с итогом задолженности"


# Заголовок разбивки: итог и оборот, после которого перечислены слагаемые.
_BREAKDOWN_ANCHOR_RE = re.compile(
    r"(?:в\s+общем\s+размере|в\s*размере|на\s+сумму|составляет)\s*"
    r"(\d[\d\s  ]*(?:[.,]\d{1,2})?)\s*(?:руб\w*\.?|₽)[^\n]{0,60}?"
    r"(?:из\s+котор\w+|из\s+них|в\s+том\s+числе|а\s+именно)\s*:?",
    re.IGNORECASE,
)
_ITEM_AMOUNT_RE = re.compile(r"(\d[\d\s  ]*(?:[.,]\d{1,2})?)\s*(?:руб\w*\.?|₽)")
_ITEM_LABELS = (
    ("penalty", re.compile(r"штраф", re.IGNORECASE)),
    ("forfeit", re.compile(r"неустойк|пен[ияей]", re.IGNORECASE)),
    ("duty", re.compile(r"пошлин", re.IGNORECASE)),
    ("interest", re.compile(r"процент", re.IGNORECASE)),
    ("principal", re.compile(r"основн\w*\s+долг|ссудн\w*\s+задолженност|кредит", re.IGNORECASE)),
)


def amount(value: Any) -> Optional[float]:
    """Денежная строка в число или None. Чистая функция."""
    if value in (None, "", []):
        return None
    text = re.sub(r"[\s  ]", "", str(value)).replace(",", ".")
    try:
        return round(float(text), 2)
    except ValueError:
        return None


def fmt(value: float) -> str:
    """Число в денежный вид «1 234,56»."""
    return f"{value:,.2f}".replace(",", " ").replace(".", ",").replace(" ", " ")


def declared_totals(text: str) -> List[float]:
    """Суммы, названные в документе общим размером требования."""
    out = []
    for rx in _DECLARED_RES:
        for m in re.finditer(rx, text or "", re.IGNORECASE):
            value = amount(m.group(1))
            if value:
                out.append(value)
    return out


def _parts(fields: Dict[str, Any]) -> Tuple[float, float, int]:
    """Сумма слагаемых долга, сумма пошлин внутри требования и число слагаемых."""
    parts = [amount(fields.get(k)) for k in _PART_FIELDS]
    duties = [amount(fields.get(k)) for k in _DUTY_FIELDS]
    filled = [v for v in parts if v is not None]
    return (sum(filled), sum(v for v in duties if v is not None), len(filled))


def apply_declared_total(fields: Dict[str, Any], text: str) -> Optional[str]:
    """Объявленный документом итог старше вычисленного по телу заявления.

    Заменяем только когда слагаемые разбивки в сумме дают объявленное число.
    Иначе значение не трогаем, расхождение помечает `check`.
    """
    if not text:
        return None
    total = amount(fields.get("totalDebt"))
    declared = declared_totals(text)
    if not declared:
        return None
    # Поле «сумма требований» означает ровно объявленный документом размер,
    # а брало подытог одного договора из тела.
    claim = amount(fields.get("requirementsSum"))
    if (total is not None and claim is not None and abs(claim - total) >= _TOLERANCE
            and any(abs(total - d) < _TOLERANCE for d in declared)):
        fields["requirementsSum"] = fmt(total)
    base, duty, count = _parts(fields)
    if count < 2 or base <= 0:
        return None
    target = next((d for d in declared if abs((base + duty) - d) < _TOLERANCE), None)
    if target is None or (total is not None and abs(total - target) < _TOLERANCE):
        return None
    value = fmt(target)
    fields["totalDebt"] = value
    fields["debtAmount"] = value
    if fields.get("requirementsSum") is not None:
        fields["requirementsSum"] = value
    return value


def _itemised_breakdowns(text: str) -> List[Tuple[float, Dict[str, float]]]:
    """Разбивки «итог, из которых: сумма — название» из текста заявления."""
    out = []
    for anchor in _BREAKDOWN_ANCHOR_RE.finditer(text or ""):
        total = amount(anchor.group(1))
        if not total:
            continue
        found: Dict[str, float] = {}
        for piece in re.split(r"[;\n]", text[anchor.end():anchor.end() + 700]):
            if not piece.strip():
                continue
            hit = _ITEM_AMOUNT_RE.search(piece)
            if not hit:
                break
            value = amount(hit.group(1))
            label = piece[hit.end():]
            matched = [name for name, rx in _ITEM_LABELS if rx.search(label)]
            # «Основной долг (кредит, проценты)» — подпись сразу двух категорий,
            # раскладывать такой блок нечем.
            category = matched[0] if len(matched) == 1 else None
            if value is None or category is None:
                break
            found[category] = round(found.get(category, 0.0) + value, 2)
        if found:
            out.append((total, found))
    return out


def _split_candidates(blocks: List[Tuple[float, Dict[str, float]]],
                      total: float) -> List[Tuple[float, float]]:
    """Пары «основной долг, проценты» из разбивок, сходящихся к общему итогу.

    Разбивка бывает одна на весь долг и бывает своя у каждого договора, тогда
    берём их все, если подытоги дают общий итог.
    """
    out = []
    whole = [(t, i) for t, i in blocks if abs(t - total) < _TOLERANCE
             and abs(sum(i.values()) - t) < _TOLERANCE]
    per_contract = [(t, i) for t, i in blocks if abs(t - total) >= _TOLERANCE
                    and abs(sum(i.values()) - t) < _TOLERANCE]
    for _total, items in whole:
        if items.get("principal") and items.get("interest"):
            out.append((items["principal"], items["interest"]))
    if per_contract and abs(sum(t for t, _ in per_contract) - total) < _TOLERANCE:
        principal = sum(i.get("principal", 0.0) for _, i in per_contract)
        interest = sum(i.get("interest", 0.0) for _, i in per_contract)
        if principal and interest:
            out.append((round(principal, 2), round(interest, 2)))
    return out


def prefer_itemised_breakdown(result: Dict[str, Any], text: str) -> Optional[str]:
    """Раздельные основной долг и проценты старше слитной формулировки просьбы.

    Банк просит «основной долг (кредит, проценты)» одной строкой, а в теле
    называет обе части по отдельности. Меняем только когда части складываются
    и в слитное значение, и в общий итог.
    """
    fields = result.get("fields")
    if not isinstance(fields, dict):
        return None
    principal = amount(fields.get("principalDebt"))
    total = amount(fields.get("totalDebt"))
    if not principal or not total or amount(fields.get("interest")):
        return None
    if not _LUMPED_PRINCIPAL_RE.search(text or ""):
        return None
    for detail_principal, detail_interest in _split_candidates(_itemised_breakdowns(text), total):
        if abs((detail_principal + detail_interest) - principal) >= _TOLERANCE:
            continue
        for field in ("principalDebt", "principalDebt13", "loanDebt"):
            if fields.get(field) is not None:
                fields[field] = fmt(detail_principal)
        for field in ("interest", "interest14"):
            if field in fields or field == "interest":
                fields[field] = fmt(detail_interest)
        for holder in (fields, result):
            breakdown = holder.get("financeBreakdown")
            if isinstance(breakdown, dict):
                breakdown["principalDebt"] = [fmt(detail_principal)]
                breakdown["interest"] = [fmt(detail_interest)]
        return fmt(detail_principal)
    return None


def _check_money(fields: Dict[str, Any], breakdown: Any, cards: List[Any],
                 text: str) -> List[Issue]:
    issues: List[Issue] = []
    total = amount(fields.get("totalDebt"))
    base, duty, count = _parts(fields)

    if total is not None:
        # Опасна одна сторона: объявленный размер больше нашего итога, то есть
        # часть требования принята за целое. Обратное нормально.
        bigger = [d for d in declared_totals(text)
                  if d - total > _TOLERANCE and abs((total + duty) - d) >= _TOLERANCE]
        if bigger:
            issues.append(Issue("totalDebt", f"{TOTAL_MISMATCH_REASON}: {fmt(max(bigger))}",
                                fields.get("totalDebt"), cleared=False))

    if total is not None and count >= 2 and base > 0:
        if not any(abs(total - variant) < _TOLERANCE for variant in (base, base + duty)):
            issues.append(Issue("totalDebt", f"{PARTS_MISMATCH_REASON}: {fmt(base + duty)}",
                                fields.get("totalDebt"), cleared=False))

    debt_amount = amount(fields.get("debtAmount"))
    if total is not None and debt_amount is not None and abs(total - debt_amount) >= _TOLERANCE:
        issues.append(Issue("debtAmount", f"{DEBT_AMOUNT_REASON}: {fields.get('totalDebt')}",
                            fields.get("debtAmount"), cleared=False))

    if isinstance(breakdown, dict):
        for field, addends in breakdown.items():
            values = [amount(v) for v in addends or []]
            current = amount(fields.get(field))
            if current is None or any(v is None for v in values) or not values:
                continue
            if abs(sum(values) - current) >= _TOLERANCE:
                issues.append(Issue(field, f"{BREAKDOWN_MISMATCH_REASON}: {fmt(sum(values))}",
                                    fields.get(field), cleared=False))

    interest = amount(fields.get("interest"))
    if (amount(fields.get("principalDebt")) and not interest
            and _LUMPED_PRINCIPAL_RE.search(text or "")):
        issues.append(Issue("principalDebt", LUMPED_PRINCIPAL_REASON,
                            fields.get("principalDebt"), cleared=False))

    card_sums = [amount(c.get("amount")) for c in cards if isinstance(c, dict)]
    if total is not None and len(card_sums) > 1 and all(v is not None for v in card_sums):
        if not any(abs(sum(card_sums) - variant) < _TOLERANCE
                   for variant in (total, total - duty)):
            issues.append(Issue("obligations", f"{CARDS_MISMATCH_REASON}: {fmt(sum(card_sums))}",
                                fields.get("totalDebt"), cleared=False))
    return issues


_DATE_RE = re.compile(r"^(\d{2})\.(\d{2})\.(\d{4})$")
# Дата события дела не может быть раньше договора, по которому спорят.
_ORDER_PAIRS = (
    ("contractDate", "courtDecisionDate", "дата договора позже судебного акта"),
    ("contractDate", "applicationDate", "дата договора позже даты заявления"),
    ("courtDecisionDate", "messageDate", "публикация раньше судебного акта"),
    ("priorDecisionDate", "applicationDate", "прежнее взыскание позже заявления"),
)


def _as_dates(value: Any) -> List[date]:
    out = []
    for part in str(value or "").split(","):
        m = _DATE_RE.match(part.strip())
        if not m:
            continue
        try:
            out.append(date(int(m.group(3)), int(m.group(2)), int(m.group(1))))
        except ValueError:
            continue
    return out


def _check_logic(fields: Dict[str, Any], today: date, debtors: int = 1) -> List[Issue]:
    issues: List[Issue] = []
    for first, second, reason in _ORDER_PAIRS:
        a, b = _as_dates(fields.get(first)), _as_dates(fields.get(second))
        if a and b and min(a) > max(b):
            issues.append(Issue(first, f"{reason}: {fields.get(second)}",
                                fields.get(first), cleared=False))

    # Только у единственного должника с единственной датой: в солидарном деле
    # поле несёт даты всех ответчиков, и несовершеннолетний созаёмщик там —
    # законное положение дел, а не дефект разбора.
    born = _as_dates(fields.get("birthDate"))
    if len(born) == 1 and debtors <= 1:
        age = today.year - born[0].year - ((today.month, today.day) < (born[0].month, born[0].day))
        if age < 18:
            issues.append(Issue("birthDate", f"должнику по дате рождения {age} лет",
                                fields.get("birthDate"), cleared=False))

    debtor_inns = {str(fields.get(k)).strip() for k in ("inn", "companyInn") if fields.get(k)}
    for field, who in (("creditorInn", "кредитора"), ("managerInn", "управляющего")):
        value = str(fields.get(field) or "").strip()
        if value and value in debtor_inns:
            issues.append(Issue(field, f"ИНН {who} совпадает с ИНН должника",
                                value, cleared=False))

    procedure, introduced = fields.get("procedureType"), fields.get("introducedProcedure")
    if procedure and introduced and procedure != introduced:
        issues.append(Issue("procedureType",
                            f"процедура расходится с введённой по делу: {introduced}",
                            procedure, cleared=False))
    return issues


def check(result: Dict[str, Any], text: str = "", today: Optional[date] = None) -> List[Issue]:
    """Претензии к согласованности результата. Значений не меняет. Чистая функция."""
    fields = result.get("fields")
    if not isinstance(fields, dict):
        return []
    issues = _check_money(fields, result.get("financeBreakdown"),
                          result.get("obligations") or [], text)
    issues += _check_logic(fields, today or date.today(),
                           len(result.get("debtors") or []))
    return issues
