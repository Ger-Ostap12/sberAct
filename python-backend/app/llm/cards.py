"""Карточки правил полей: без карточки поле модели не отдаётся.

Карточка говорит, где искать окно (метка поля), какие значения в нём считать
кандидатами (тип для сканера значений) и как спросить. Кандидатов даёт сканер
по ФОРМЕ значения, а не новая регулярка на каждое поле.
"""
import re
from dataclasses import dataclass

import label_synonyms
import value_scanners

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
    `array` — имя массива карточек формы, если поле живёт в них.
    """

    field: str
    kind: str
    anchor: re.Pattern
    ask: str
    limit: int = 6
    enabled: bool = False
    array: str = ""
    # Сколько кандидатов должно быть в окне, чтобы вопрос вообще задавался.
    # Один кандидат — ответ предопределён (ноль модель не называет никогда),
    # и подтверждение им не несёт никаких сведений: решение Андрея 29.11.2026
    # — спрашивать только при выборе.
    need: int = 2
    # Сколько карточек массива проверять. Замер идёт по ПЕРВОЙ (ожидания
    # описывают её), а на второй вопрос другой: «а это чьё значение» — и
    # замера под него нет. Больше одной — только после отдельного замера.
    items: int = 1


def _anchor(*words: str) -> re.Pattern:
    return re.compile("|".join(words), re.IGNORECASE)


def _labels(labels) -> str:
    """Альтернатива из реестра меток: формулировки сторон держит он, не мы."""
    return label_synonyms.labels_alternation(labels)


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
         "Какое значение фрагмент называет общей суммой задолженности?",
         enabled=True),
    Card("stateDuty", "money",
         _anchor(r"госпошлин\w+", r"государственн\w+\s+пошлин\w+", r"\bпошлин\w+"),
         # Пошлин в заявлении бывает две: ссудная в разбивке долга и банкротная,
         # уплаченная заявителем. Уточнение вопроса до «уплаченной заявителем»
         # замер отверг: ложных расхождений стало 3 вместо 2.
         "Какое значение фрагмент называет государственной пошлиной?",
         enabled=True),

    # Поля, которые раньше вёл слой блочных подсказок (пункт 7.11). Там модель
    # отдавала ТЕКСТ и на плохом окне сочиняла; здесь она выбирает номер
    # кандидата, найденного по форме значения. Все выключены до замера.
    Card("inn", "inn", _anchor(r"\bИНН\b"),
         "Какое значение фрагмент называет ИНН должника?", array="debtors"),
    Card("snils", "snils", _anchor(r"\bСНИЛС\b"),
         "Какое значение фрагмент называет СНИЛС должника?", array="debtors"),
    Card("birthDate", "date", _anchor(r"дата\s+рождения", r"\bг\.?\s?р\.", r"родил\w+"),
         "Какая дата является датой рождения должника?", array="debtors",
         enabled=True),
    Card("name", "fio", _anchor(_labels(label_synonyms.DEBTOR_HEADER_LABELS)),
         "Какое из имён принадлежит должнику?", array="debtors", enabled=True),
    Card("address", "address", _anchor(_labels(label_synonyms.DEBTOR_HEADER_LABELS)),
         "Какой адрес принадлежит должнику?", array="debtors", enabled=True),

    Card("name", "fio", _anchor(_labels(label_synonyms.THIRD_PARTY_HEADER_LABELS)),
         "Какое из имён принадлежит третьему лицу?", array="thirdParties"),
    Card("inn", "inn", _anchor(r"\bИНН\b"),
         "Какое значение фрагмент называет ИНН третьего лица?", array="thirdParties"),
    Card("address", "address", _anchor(_labels(label_synonyms.THIRD_PARTY_HEADER_LABELS)),
         "Какой адрес принадлежит третьему лицу?", array="thirdParties"),

    Card("representativeName", "fio",
         _anchor(r"представител\w+", r"по\s+доверенности"),
         "Какое из имён принадлежит представителю истца?", enabled=True),
    Card("courtAddress", "address", _anchor(r"\bсуд\w*"),
         "Какой адрес принадлежит суду?"),

    Card("cadastralNumber", "cadastral", _anchor(r"кадастров\w+"),
         "Какое значение фрагмент называет кадастровым номером объекта?",
         array="mortgageProperties"),
    Card("address", "address",
         _anchor(r"кадастров\w+", r"квартир\w+", r"жил\w+\s+дом", r"объект\w*",
                 r"помещен\w+"),
         "Какой адрес принадлежит предмету ипотеки?", array="mortgageProperties"),
    Card("value", "money",
         _anchor(r"рыночн\w+\s+стоимост\w+", r"стоимост\w+", r"оцен\w+"),
         "Какое значение фрагмент называет стоимостью предмета ипотеки?",
         array="mortgageProperties"),
    Card("startingPrice", "money",
         _anchor(r"начальн\w+\s+продажн\w+", r"начальн\w+\s+цен\w+"),
         "Какое значение фрагмент называет начальной продажной ценой?",
         array="mortgageProperties"),

    Card("contractDate", "date", _anchor(r"договор\w*"),
         "Какая дата является датой заключения договора?", array="obligations",
         enabled=True),
)

CARDS_BY_FIELD = {card.field: card for card in CARDS if not card.array}
# Карточки массивов — по «массив.поле»: имена полей в массивах повторяются
# (`name` есть и у должника, и у третьего лица).
CARDS_BY_ITEM = {"%s.%s" % (card.array, card.field): card
                 for card in CARDS if card.array}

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


_MONEY_PATTERN = r"\d[\d  ]*(?:[.,]\d{1,2})?\s*(?:руб\w*\.?|₽|р\.)"
_MONEY_HERE = re.compile(_MONEY_PATTERN)

# Обратная раскладка «подпись – значение»: по ней решается, разворачивать ли
# пары. Судить по словам перед первой суммой нельзя — перечисление часто
# начинается прямо в предложении, и проза впереди выглядит как подпись.
_LABEL_THEN_VALUE = re.compile(
    r"(?P<label>[А-Яа-яЁё][^\d\n;]{2,70}?)"
    r"\s*[-–—]\s*"
    r"(?P<value>" + _MONEY_PATTERN + r")")

# «…штрафы, расходы предыдущего взыскателя, а всего 36800,00 руб.»: слова
# «а всего» принадлежат ИТОГУ, а не предыдущему пункту. При развороте их надо
# вернуть перед итогом, иначе итог остаётся без подписи, а подпись чужого
# пункта притягивает его к себе.
_TOTAL_TAIL = re.compile(r"[,;]?\s*(?:а\s+)?(?:всего|итого)\s*$", re.IGNORECASE)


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


def _without_total_tail(label: str) -> tuple:
    """Подпись пункта и отрезанный от неё зачин итога («а всего»)."""
    подпись = (label or "").strip(" ,;")
    найден = _TOTAL_TAIL.search(подпись)
    if найден is None:
        return подпись, ""
    return подпись[:найден.start()].strip(" ,;"), подпись[найден.start():].strip(" ,;")


def label_first(fragment: str) -> str:
    """Развернуть пары «значение – подпись» в «подпись – значение».

    Раскладка определяется СРАВНЕНИЕМ: каких пар в области больше — «значение –
    подпись» или «подпись – значение». Локально одна пара от другой неотличима
    (конец одного пункта и начало следующего выглядят одинаково), поэтому решает
    перевес, а при равенстве фрагмент остаётся как есть.

    Прежнее правило судило по словам перед первой суммой и ломалось на
    перечислении внутри предложения: «1) Договор №4618795005 от 05.05.2025
    задолженность 16000,00 руб. - сумма основного долга, 4480,00 руб. - сумма
    процентов…». Замер на этом заявлении (30.11.2026): без разворота модель
    отвечает на вопрос о процентах «16320,00» (штрафы), с разворотом —
    «4480,00».
    """
    start = _enumeration_start(fragment)
    head, region = fragment[:start], fragment[start:]
    pairs = list(_VALUE_THEN_LABEL.finditer(region))
    if len(_LABEL_THEN_VALUE.findall(region)) >= len(pairs):
        return fragment  # подпись уже впереди
    if len(pairs) < 2:
        return fragment
    pieces, cursor = [head], 0
    for номер, pair in enumerate(pairs):
        # Точка с запятой между пунктами обязательна: запятая исходника уходит
        # в подпись, и без разделителя пункты склеиваются («57439.17 руб.
        # проценты – 45273.55 руб. пени»), а модель снова съезжает на строку.
        между = region[cursor:pair.start()].rstrip(" ,;")
        pieces.append(между + " " if между else "")
        if номер:
            pieces.append("; ")
        подпись, хвост = _without_total_tail(pair.group("label"))
        if not подпись:
            # Подписи не осталось — разворачивать нечего, пункт идёт как есть.
            pieces.append(pair.group(0))
        else:
            pieces.append("%s – %s" % (подпись, pair.group("value").strip()))
            if хвост:
                pieces.append(" " + хвост)
        cursor = pair.end()
    pieces.append(region[cursor:])
    return " ".join("".join(pieces).split())


# Адрес сканируется ДО КОНЦА СТРОКИ, поэтому фрагмент с ним нельзя склеивать
# в одну строку: иначе в адрес уезжает запись следующей стороны целиком.
LINE_SENSITIVE_KINDS = frozenset(("address",))


def _lines(text: str) -> str:
    """Пробелы приводим, переводы строк сохраняем, пустые строки убираем."""
    строки = [" ".join(s.split()) for s in text.split("\n")]
    return "\n".join(s for s in строки if s)


def _neighbours(text: str, left: int, right: int) -> tuple:
    """Границы окна, расширенного на один абзац в каждую сторону."""
    nxt = text.find("\n", right + 1)
    return (text.rfind("\n", 0, max(0, left - 1)) + 1,
            len(text) if nxt < 0 else nxt)


def _with_choice(text: str, left: int, right: int, kind: str, need: int) -> tuple:
    """Окно, расширенное абзацами, пока в нём не появится выбор из `need` значений.

    Вопрос с одним кандидатом не проверяет ничего: ноль модель не называет
    никогда, и ответ предопределён. Для полей роли («чей это ИНН») выбор и есть
    смысл проверки, поэтому окно растёт — но не дальше потолка.
    """
    while len(value_scanners.scan_all(text[left:right], (kind,))) < need:
        шире = _neighbours(text, left, right)
        if шире == (left, right) or (шире[1] - шире[0]) > FRAGMENT_CAP:
            break
        left, right = шире
    return left, right


def fragment_at(text: str, start: int, end: int, kind: str = "", need: int = 1) -> str:
    """Фрагмент для вопроса: абзац с меткой, обрезанный по потолку вокруг неё."""
    left, right = _paragraph(text, start, end)
    if need > 1 and kind:
        left, right = _with_choice(text, left, right, kind, need)
    if right - left > FRAGMENT_CAP:
        margin = (FRAGMENT_CAP - (end - start)) // 2
        left = max(left, start - max(margin, 0))
        right = min(right, end + max(margin, 0))
    if kind in LINE_SENSITIVE_KINDS:
        return _lines(text[left:right])
    return label_first(" ".join(text[left:right].split()))
