"""Карточки правил полей: без карточки поле модели не отдаётся.

Карточка говорит, где искать окно (метка поля), какие значения в нём считать
кандидатами (тип для сканера значений) и как спросить. Кандидатов даёт сканер
по ФОРМЕ значения, а не новая регулярка на каждое поле.
"""
import re
from dataclasses import dataclass

# Окно — абзац с меткой. Короткий абзац (ячейка таблицы) дополняется соседями:
# в ячейке нет ни суммы рядом, ни формулировки, по которой выбирать.
_SHORT_PARAGRAPH = 120
# Потолок только страховкой: границы структурные, но абзац бывает на страницу,
# а длинный фрагмент стоит времени (замер 7.1.0: 8 с на 3500 знаках).
FRAGMENT_CAP = 1600


@dataclass(frozen=True)
class Card:
    """Правило одного поля: окно, тип значений, вопрос, предел кандидатов.

    `enabled` ставится только после замера поля с нулём неверных подтверждений
    (tools/llm_field_measure.py): карточка без замера остаётся выключенной.
    """

    field: str
    kind: str
    anchor: re.Pattern
    ask: str
    limit: int = 6
    enabled: bool = False


def _anchor(*words: str) -> re.Pattern:
    return re.compile("|".join(words), re.IGNORECASE)


# Формулировки меток взяты из паттернов разбора (patterns.py) и из подписей
# слагаемых (amounts_mixin.classify): «штраф» — это penalties, «неустойка» и
# «пени» — forfeit, путать их нельзя.
CARDS = (
    Card("principalDebt", "money",
         _anchor(r"основн\w+\s+долг", r"основн\w+\s+сумм\w+", r"тело\s+долга",
                 r"основн\w+\s+задолженност\w+"),
         "Какое значение фрагмент называет основным долгом?", enabled=True),
    Card("interest", "money",
         _anchor(r"процент\w*"),
         "Какое значение фрагмент называет процентами?", enabled=True),
    Card("forfeit", "money",
         _anchor(r"неустойк\w+", r"\bпени\b", r"\bпеня\b"),
         "Какое значение фрагмент называет неустойкой или пенями?", enabled=True),
    # Штрафы выключены: в ожиданиях подписи «Штраф» нет ни разу, значит
    # замерить поле не на чем, а без замера поле не включается (пункт 7.9).
    Card("penalties", "money",
         _anchor(r"штраф\w*"),
         "Какое значение фрагмент называет штрафом?"),
    Card("totalDebt", "money",
         _anchor(r"задолженност\w+", r"требован\w+", r"\bитого\b", r"\bвсего\b",
                 r"цена\s+иска", r"остат\w+\s+долг\w*", r"сумм\w+\s+долга"),
         "Какое значение фрагмент называет общей суммой задолженности?", enabled=True),
    Card("stateDuty", "money",
         _anchor(r"госпошлин\w+", r"государственн\w+\s+пошлин\w+", r"\bпошлин\w+"),
         "Какое значение фрагмент называет государственной пошлиной?", enabled=True),
)

CARDS_BY_FIELD = {card.field: card for card in CARDS}

# Автозаполнение пустого поля запрещено там, где значение нечем проверить
# независимо: ФИО, адрес, название организации. Ошибка в них уезжает в акт
# именем живого человека, а контрольной суммы у них нет (пункт 7.6).
NEVER_FILLED_KINDS = frozenset(("fio", "address", "org"))


def _paragraph(text: str, start: int, end: int) -> tuple:
    """Границы абзаца с меткой; короткий абзац дополняется соседними."""
    left = text.rfind("\n", 0, start) + 1
    right = text.find("\n", end)
    right = len(text) if right < 0 else right
    if right - left < _SHORT_PARAGRAPH:
        left = text.rfind("\n", 0, max(0, left - 1)) + 1
        nxt = text.find("\n", right + 1)
        right = len(text) if nxt < 0 else nxt
    return left, right


# Перечисление «значение – подпись» модель читает со сдвигом: подпись относит
# к следующему значению, и первое значение остаётся единственным верным (замер
# 7.4.5: 8 документов из 29 по процентам, уверенность при этом полная).
# Поэтому пары разворачиваем — подпись вперёд. Набор значений не меняется.
_VALUE_THEN_LABEL = re.compile(
    r"(?P<value>\d[\d  ]*(?:[.,]\d{1,2})?\s*(?:руб\w*\.?|₽|р\.))"
    r"\s*[-–—]\s*"
    r"(?P<label>[^\d\n][^-–—\n]{2,70}?)"
    r"(?=\s*[;\-–—]?\s*\d|\s*$)")


_MONEY_HERE = re.compile(r"\d[\d  ]*(?:[.,]\d{1,2})?\s*(?:руб\w*\.?|₽|р\.)")
_WORDS_HERE = re.compile(r"[А-Яа-яЁё]{3,}")


def _enumeration_start(fragment: str) -> int:
    """Начало перечисления: после двоеточия, за которым идут хотя бы две суммы.

    Нужно именно начало: «в размере 75 445,80 руб., из которых: …» — сумма до
    двоеточия это итог, а не пункт списка, и по ней о раскладке судить нельзя.
    """
    start = 0
    for mark in re.finditer(r":", fragment):
        tail = fragment[mark.end():]
        if len(_MONEY_HERE.findall(tail)) >= 2:
            start = mark.end()
    return start


def label_first(fragment: str) -> str:
    """Развернуть пары «значение – подпись» в «подпись – значение».

    Раскладка определяется по ПЕРВОМУ пункту перечисления: пара «значение –
    подпись» локально неотличима от конца одного пункта и начала следующего.
    """
    start = _enumeration_start(fragment)
    head, region = fragment[:start], fragment[start:]
    first = _MONEY_HERE.search(region)
    if first is None or _WORDS_HERE.search(region[:first.start()]):
        return fragment  # подпись уже впереди
    pairs = list(_VALUE_THEN_LABEL.finditer(region))
    if len(pairs) < 2:
        return fragment
    pieces, cursor = [head], 0
    for pair in pairs:
        pieces.append(region[cursor:pair.start()])
        pieces.append("%s – %s" % (pair.group("label").strip(" ,;"),
                                   pair.group("value").strip()))
        cursor = pair.end()
    pieces.append(region[cursor:])
    return " ".join("".join(pieces).split())


def fragment_at(text: str, start: int, end: int) -> str:
    """Фрагмент для вопроса: абзац с меткой, обрезанный по потолку вокруг неё."""
    left, right = _paragraph(text, start, end)
    if right - left > FRAGMENT_CAP:
        margin = (FRAGMENT_CAP - (end - start)) // 2
        left = max(left, start - max(margin, 0))
        right = min(right, end + max(margin, 0))
    return label_first(" ".join(text[left:right].split()))
