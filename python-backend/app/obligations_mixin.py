import itertools
import logging
import re
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Dict, List, Optional

from claim_basis import CONTRACT_NUMBER, basis_alternation, general_obligation_pattern
from org_normalizer import date_in_law_context
from patterns import with_money_class

logger = logging.getLogger(__name__)

# Судебный акт, названный НЕПОСРЕДСТВЕННО перед номером: «вынесен судебный
# приказ № 2-5481/2024». Якорь на конец окна — иначе слово «приказ» из другого
# предложения объявляло бы судебным любой следующий номер.
_JUDICIAL_BEFORE_RE = re.compile(
    r"(?:судебн\w+\s+приказ\w*|исполнительн\w+\s+(?:лист\w*|документ\w*)|"
    r"решени\w*\s+суда|определени\w*\s+суда|постановлени\w*\s+суда)"
    r"[^.\n]{0,60}$", re.IGNORECASE)

# Договор со своим номером в той же строке. Виды берём из реестра `claim_basis`
# БЕЗ судебных: сравниваем именно акт с договором, а не акт с актом.
_CONTRACT_NUMBER_IN_LINE_RE = re.compile(
    r"(?:" + basis_alternation(["credit", "loan", "surety", "pledge",
                                "assignment", "other"]) + r")"
    r"[^.\n]{0,40}?№\s*(" + CONTRACT_NUMBER + r")", re.IGNORECASE)

# Доля документа, внутри которой слово-якорь ещё может быть ЗАГОЛОВКОМ.
# Замер по корпусу: медиана 7%, худший законный случай 22%, выше 30% нет.
_TITLE_MAX_OFFSET = 0.4

# Денежная сумма внутри блока обязательства.
#
# Класс числа ОБЯЗАН включать точку: копейки банки пишут и через запятую
# («2789060,93»), и через точку («7371840.35»). Прежний класс [0-9\s,]+ на
# точке обрывался, копейки терялись, и карточка несла «7 371 840,00» вместо
# «7 371 840,35» — три документа корпуса.
# Копейки бывают ОТОРВАНЫ пробелом — «138 909, 16 руб.» (артефакт
# конвертера). Пробел разрешён только после ЗАПЯТОЙ: точка с пробелом —
# это конец предложения, и «в размере 500000. 15 марта» иначе дало бы
# копейки «15».
_MONEY = r"(\d[\d\s\u00a0\u202f]*(?:,\s?\d{1,2}|\.\d{1,2})?)"

# Две вёрстки одной и той же мысли. Первая — «образовалась задолженность
# в размере X руб.». Вторая — «…задолженности по кредитному договору от
# 26.10.2023 №6123013561-23-1 составляет X руб.»; на трёх документах корпуса
# фразы «образовалась» нет вовсе, и карточка получала выдуманный «0,00».
#
# Между «договору» и «составляет» окно в 140 знаков, а не [^.]: в разрыв
# попадают дата договора и его номер, оба с точками.
_AMOUNT_PATTERNS = (
    r"образовалась\s+задолженность\s+в\s+размере[:\s]*" + _MONEY
    + r"\s*(?:руб|рублей|₽|р\.?)",
    r"образовалась\s+задолженность\s+в\s+размере[:\s]*" + _MONEY,
    r"задолженност\w+\s+по\s+(?:\w+\s+){0,2}договору[\s\S]{0,140}?"
    r"составляет[:\s]*" + _MONEY + r"\s*(?:руб|рублей|₽|р\.?)",
)

# Итог по КОНКРЕТНОМУ договору: «Итого, общая сумма задолженности по договору
# №332552560: 679023.89 руб.». Номер подставляется в паттерн, поэтому сумма не
# может приехать от соседнего обязательства — а в заявлении их бывает десяток.
# Номер подставляется ЗАМЕНОЙ подстроки, а не str.format: в самих регулярках
# полно фигурных скобок ({0,20}, {1,2}), и format на них падает KeyError.
_НОМЕР = "<НОМЕР>"
_AMOUNT_BY_CONTRACT = (
    r"сумма\s+задолженности\s+по\s+договору\s*№?\s*" + _НОМЕР
    + r"\b[^\d]{0,20}" + _MONEY + r"\s*(?:руб|рублей|₽|р\.?)",
    r"задолженности\s+по\s+договору\s*№?\s*" + _НОМЕР
    + r"\b[^\d]{0,20}" + _MONEY + r"\s*(?:руб|рублей|₽|р\.?)",
    # Третья вёрстка (Совкомбанк, ЦДУ Инвест и др.): «По кредитному договору
    # № N от "22" апреля 2024 года - в размере 218574.56 руб.». Между номером
    # и суммой стоит дата ПРОПИСЬЮ, поэтому разрыв здесь не «всё, кроме цифр»,
    # как в формах выше, а окно в строке: цифры даты его не рвут. Якорем
    # служит «в размере» сразу за разрывом — чужая сумма так не подставится.
    r"договор\w*(?:\s+\w+){0,2}\s*:?\s*№?\s*" + _НОМЕР
    + r"\b[^\n]{0,60}?в\s+размере[:\s]*" + _MONEY,
)

# Дата заключения, названная ПРОЗОЙ и ОДИН раз на весь документ: «06.09.2013
# года между АО «Банк Русский Стандарт» и Должником были заключены Кредитные
# договоры». Своего «от DATE» у номера в таких заявлениях нет нигде, и карточка
# уходила на форму с «Не указана» (три заявления Русского Стандарта).
#
# Берётся ТОЛЬКО когда такая фраза в документе единственная: при нескольких
# договорах разных дат выбор был бы гаданием. Замер по корпусу: фраза одна у
# девяти документов, из них карточка без даты — ровно у этих трёх.
_CONCLUDED_PROSE_RE = re.compile(
    r"(?<!\d)([0-3]?\d[.,][01]?\d[.,]\d{4})\s*(?:год\w*|г\.)?\s*"
    r"между\b[^.\n]{0,250}?заключен",
    re.IGNORECASE)

# Поручительство, названное БЕЗ номера: «В обеспечение обязательств ООО
# Парадигма по Генеральному соглашению между Банком и ООО Оргтехника заключен
# договор поручительства от 26.06.2025». Канон требует «№» и такую запись не
# видел вовсе, хотя дедуп безномерные обязательства (ключ дата + тип) уже
# пропускает. Отрицание «(?!\s*№)» отсекает обычную нумерованную запись —
# её берёт основной проход, иначе карточка задвоилась бы.
_SURETY_NO_NUM_RE = re.compile(
    r"договор\w*\s+поручительств\w*\s+от\s+"
    r"([0-3]?\d[.,][01]?\d[.,]\d{4})(?!\s*№)",
    re.IGNORECASE)

# ⚠️ ЗДЕСЬ БЫЛА ПРОВЕРКА «ЧЬЁ ЭТО ПОРУЧИТЕЛЬСТВО» — УБРАНА ЗАМЕРОМ, 03.10.2026.
#
# По одному кредиту банк берёт НЕСКОЛЬКИХ поручителей и называет их договоры
# подряд (корпус-28: П02 на должника и П01 на второго поручителя, у которого
# своё дело). Напрашивалось правило «берём поручительство, в объявлении
# которого стоит должник». Замер по всем 101 документу: правило не меняет
# НИ ОДНОЙ карточки — чужое П01 и без него не попадает в разбор, потому что
# его номер стоит на СЛЕДУЮЩЕЙ СТРОКЕ, а окно до «№» перенос не пересекает
# (`[^№\n]{0,80}?`). Проверить правило корпусом нечем, а отнимать карточки
# оно может — поэтому его нет.
#
# Риск остаётся: если конвертер однажды положит чужое поручительство в одну
# строку с номером, карточка появится. Признак — лишнее обязательство у
# должника-поручителя; тогда правило вернуть вместе с документом-свидетелем.

# Хвост документа: перечень приложений и платёжные реквизиты. Метка считается
# хвостом, только если стоит дальше 55% длины — выше по тексту те же слова
# встречаются по существу («приложение к договору»).
_TAIL_MARK_RE = re.compile(
    r"(?:^|\n)\s*(?:приложени\w*\s*:|реквизиты\s+(?:для|перечисления|банка)|"
    r"назначение\s+платежа)", re.IGNORECASE)
_TAIL_MIN_OFFSET = 0.55

# Тело ОБЪЯВИЛО свой договор: «на основании кредитного договора № 67177
# (далее по тексту - Кредитный договор)». Такое заявление говорит о ОДНОМ
# договоре, и другой номер в платёжных реквизитах — ссылка на тот же долг.
_CONTRACT_DEFINED_RE = re.compile(
    r"\(\s*далее[^)]{0,40}?(?:кредитн\w+\s+договор|договор\w*\s+займа|"
    r"кредитн\w+\s+соглашени)\w*\s*\)", re.IGNORECASE)


# Окно обрывается структурно: на номере другого договора или на конце абзаца.
# Потолок в знаках оставлен страховкой, но кандидат выбирается не близостью, а
# формулировкой: расстояние зависит от типографики, формулировка — нет.
_CANDIDATE_LIMIT = 900

# Сумму вводит слово о долге. «Выдало кредит в сумме» и «в пределах суммы» —
# это выданный кредит и предел поручительства, а не долг по договору.
_DEBT_BEFORE_RE = re.compile(
    r"(?:итого|задолженност\w*|долг\w*|требовани\w*)[^;\n]{0,60}$", re.IGNORECASE)
_NOT_DEBT_BEFORE_RE = re.compile(
    r"(?:в\s+пределах\s+суммы|выда\w+|предостав\w+|перечисл\w+)[^;\n]{0,40}$", re.IGNORECASE)
_SPACES_RE = re.compile(r"[ 	  ]+")
_PARAGRAPH_END_RE = re.compile(r"\n[ \t]*\n")
_CANDIDATES_PER_CARD = 4
_KOPECK = Decimal("0.02")

# Предел поручительства — не долг: «обязался отвечать … в пределах суммы
# 1 400 000 000,00 руб.» стоит одинаковой цифрой у всех девяти поручительств.
_LIMIT_BEFORE_RE = re.compile(r"в\s+пределах\s+суммы", re.IGNORECASE)


def _decimal(value: Any) -> Optional[Decimal]:
    from money_utils import decimal_amount

    return decimal_amount(str(value or "")) if value not in (None, "") else None


class ObligationsMixin:
    if TYPE_CHECKING:
        # Реализованы в document_analyzer.DocumentAnalyzer / amounts_mixin.AmountsMixin;
        # здесь только для Pyright (mixin-класс вызывает методы, которые появятся
        # в итоговом составном классе DocumentAnalyzer).
        def clean_extracted_value(self, value: str) -> str: ...
        def normalize_amount_value(self, value: str) -> str: ...
        def find_date_near_contract(self, text: str, contract_number: str) -> str: ...
        def detect_obligation_type(self, text: str, contract_number: str) -> str: ...

    def fill_card_amounts_by_total(self, obligations: List[Dict[str, Any]],
                                   fields: Dict[str, Any], text: str) -> None:
        """Сумма карточки, когда документ назвал долг только в итоге.

        Принимается лишь то, что СОХРАНЯЕТ объявленный итог: единственная
        карточка равна ему, набор из нескольких сходится с ним до копейки и
        притом единственный. Иначе карточка остаётся пустой: предел
        поручительства и выданный кредит — не долг по договору.
        """
        if not obligations or any(o.get("amount") for o in obligations):
            return
        total = _decimal(fields.get("totalDebt")) or _decimal(fields.get("debtAmount"))
        if total is None or total <= 0:
            return

        if len(obligations) == 1:
            self._set_card_amount(obligations[0], total)
            logger.debug(f"Сумма единственной карточки взята из итога: {total}")
            return

        duty = _decimal(fields.get("loanStateDuty17")) or _decimal(fields.get("stateDuty"))
        targets = [total] + ([total - duty] if duty else [])
        numbers = [str(o.get("contractNumber") or "").strip() for o in obligations]
        # Пробелы к одному: «1  486  740,70» из кривой вёрстки денежный разбор
        # не читает, и набор кандидатов зависел бы от вёрстки.
        flat = _SPACES_RE.sub(" ", text or "")
        pools = [self._amount_candidates(flat, number, numbers) for number in numbers]
        if any(not pool for pool in pools):
            return
        choices = [combo for combo in itertools.product(*pools)
                   if any(abs(sum(combo) - target) <= _KOPECK for target in targets)]
        if len(choices) != 1:
            if choices:
                logger.debug(f"Суммы карточек неоднозначны: сочетаний {len(choices)}")
            return
        for card, value in zip(obligations, choices[0], strict=True):
            self._set_card_amount(card, value)
        logger.debug(f"Суммы карточек приняты по сходимости с итогом: {choices[0]}")

    def _set_card_amount(self, card: Dict[str, Any], value: "Decimal") -> None:
        card["amount"] = self.normalize_amount_value(str(value))
        card["amountValue"] = float(value)

    def _amount_candidates(self, text: str, contract_number: Optional[str],
                           all_numbers: Optional[List[str]] = None) -> List["Decimal"]:
        """Суммы в окне после номера договора. Предел поручительства исключён.

        Окно обрывается на номере ЛЮБОГО другого договора: иначе в кандидаты
        одной карточки попадают составные части общего долга («1 180 576,92 —
        основной долг, 21 333,41 — неустойка» на два договора сразу), и набор
        «сходится» с итогом, разложив разбивку по карточкам.
        """
        number = str(contract_number or "").strip()
        if len(number) < 3:
            return []
        others = [n for n in (all_numbers or []) if n and n != number and len(n) >= 3]
        out = []
        for hit in re.finditer(re.escape(number), text):
            window = text[hit.end():hit.end() + _CANDIDATE_LIMIT]
            cuts = [window.find(n) for n in others if window.find(n) != -1]
            end = _PARAGRAPH_END_RE.search(window)
            if end:
                cuts.append(end.start())
            if cuts:
                window = window[:min(cuts)]
            for m in re.finditer(_MONEY + r"\s*(?:руб|рублей|₽)", window, re.IGNORECASE):
                before = window[:m.start()]
                if not _DEBT_BEFORE_RE.search(before) or _NOT_DEBT_BEFORE_RE.search(before):
                    continue
                value = _decimal(m.group(1))
                if value and value > 0:
                    out.append(value)
        return sorted(set(out), reverse=True)[:_CANDIDATES_PER_CARD]

    def _amount_for_contract(self, text: str, contract_number: str) -> Optional[str]:
        """Сумма долга по договору с ЭТИМ номером, или None.

        Нужна сборщику, который находит только номера договоров: карточка
        уходила на форму без суммы вовсе. Якорь — сам номер, поэтому чужая
        сумма подставиться не может; когда фразы нет, поле остаётся пустым,
        а не превращается в выдуманный «0,00».
        """
        if not contract_number:
            return None
        num = re.escape(contract_number.strip())
        for шаблон in _AMOUNT_BY_CONTRACT:
            m = re.search(шаблон.replace(_НОМЕР, num), text, re.IGNORECASE)
            if m:
                return self.normalize_amount_value(m.group(1))
        return None

    def _parse_obligation_blocks(self, extracted_fields, text, obligations, obligation_blocks):
        """Разбор блоков «Обязательство N:»: номер/дата договора, суммы, тип. Аппендит в obligations (по ссылке). Вынесено из extract_obligations."""
        for i, obligation_data in enumerate(obligation_blocks):
            # Проверяем формат данных
            if not isinstance(obligation_data, tuple) or len(obligation_data) < 2:
                logger.warning(f"Некорректный формат данных обязательства: {obligation_data}")
                continue

            obligation_num = obligation_data[0] if obligation_data[0] else str(i + 1)
            block_text = obligation_data[1] if len(obligation_data) > 1 and obligation_data[1] else ""

            if not block_text:
                logger.warning(f"Пустой блок текста для обязательства {obligation_num}")
                continue

            logger.debug(f"Обрабатываем блок обязательства {obligation_num}: {block_text[:100] if len(block_text) > 100 else block_text}...")

            # Извлекаем дату из начала блока (первая дата в формате ДД.ММ.ГГГГ)
            date_match = re.search(r'(\d{1,2}[.,]\d{1,2}[.,]\d{4})', block_text)
            contract_date = date_match.group(1) if date_match and date_match.groups() else 'Не указана'

            # Извлекаем номер договора после "заключили кредитный договор".
            # Класс номера включает ЗАГЛАВНУЮ латиницу (номера вида
            # «5221L85XS2TR2Q0QG2UW3F»), иначе номер обрезается на первой латинской
            # букве. Строчные НЕ включаем — они срезают приклеенный предлог «о»
            # («…-2о предоставлении…» «…-2») сами по себе.
            contract_match = re.search(r'заключили\s+кредитный\s+договор[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]+)', block_text)
            if not contract_match:
                # Эмиссионный контракт (возобновляемая кредитная линия кредитная
                # карта): «подписания эмиссионного контракт №99ТКПР…». Берём ДО
                # общего «договор №…», иначе на хвосте последнего блока (он тянется
                # до конца текста) ловится мусор вроде «договоромипотеки».
                contract_match = re.search(
                    r'эмиссионн\w*\s+контракт\w*\s*№?\s*([А-ЯЁ0-9/-]+)',
                    block_text, re.IGNORECASE)
            if not contract_match:
                # Кредитная карта: номер печатают с УДВОЕННЫМ «№» («Должнику
                # была выдана кредитная карта № № 220220XXXXXX4210») и под
                # маской из X. Ветка договора обрывалась на втором «№», блок
                # уходил с заглушкой «Договор_N», и в неё потом подставлялся
                # номер СОСЕДНЕГО обязательства (свежие-9, блок 8).
                contract_match = re.search(
                    r'кредитн\w+\s+карт\w*\s*(?:№\s*){1,2}([A-ZА-ЯЁ0-9/-]{6,})',
                    block_text, re.IGNORECASE)
            space_num_raw = None
            if not contract_match:
                sm = re.search(r'договор\w*\s*№\s*(\d{6,}(?:\s+\d{1,4}){1,3})(?=\s+от\s+\d|[\s,;.]|$)', block_text)
                if sm:
                    space_num_raw = sm.group(1).strip()
            if not contract_match and not space_num_raw:
                # Просто номер договора (с ЗАГЛАВНОЙ латиницей, без строчных).
                # Окончание слова обязательно: блок пишет «взыскана
                # задолженность по кредитному договорУ № 186410», и без `\w*`
                # поиск не совпадал НИГДЕ в блоке — карточка получала заглушку
                # и чужой номер соседнего обязательства (свежие-16).
                contract_match = re.search(r'договор\w*[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]+)', block_text)

            if space_num_raw:
                contract_number = re.sub(r'\s+', '-', space_num_raw)
                num_for_type = space_num_raw  # в тексте номер с пробелами — по нему ищем тип
            else:
                найденный = (self.clean_extracted_value(contract_match.group(1))
                             if contract_match and contract_match.groups() else None)
                # Блочный путь номер НЕ проверял вовсе: окончание слова открыло
                # доступ к огрызкам вроде «Д» из «(далее – «Договор»)». Заглушка
                # честнее выдуманного номера — её видно и на форме, и в отчётах.
                if найденный and not self._is_valid_contract_number(найденный):
                    logger.debug(f"Номер блока отброшен как непохожий на номер: {найденный!r}")
                    найденный = None
                contract_number = найденный or f'Договор_{obligation_num}'
                num_for_type = contract_number

            # Сумма долга по обязательству — лесенкой: сначала строгая фраза
            # с «руб.» на конце, затем она же без единицы, затем вторая
            # вёрстка. Порядок важен: общая формулировка ниже строгой.
            amount_match = None
            for _pat in _AMOUNT_PATTERNS:
                amount_match = re.search(_pat, block_text, re.IGNORECASE)
                if amount_match:
                    break

            raw_amount = amount_match.group(1) if amount_match and amount_match.groups() else '0'
            normalized_amount_str = self.normalize_amount_value(raw_amount)
            obligation_amount_value = 0.0
            try:
                obligation_amount_value = float(normalized_amount_str.replace(' ', '').replace(',', '.'))
            except (ValueError, AttributeError):
                obligation_amount_value = 0.0
            # Сохраняем строковое значение, чтобы не потерять копейки
            obligation_amount = normalized_amount_str or '0'

            # Извлекаем сумму выдачи кредита из фразы "в сумме X рублей"
            issued_amount_match = re.search(with_money_class(r'в\s+сумме\s+([0-9\s,]+(?:[.,][0-9]+)?)\s*руб'), block_text, re.IGNORECASE)
            issued_amount_value = 0.0
            issued_amount = None
            if issued_amount_match:
                issued_raw = issued_amount_match.group(1)
                issued_norm = self.normalize_amount_value(issued_raw)
                try:
                    issued_amount_value = float(issued_norm.replace(' ', '').replace(',', '.'))
                    issued_amount = issued_norm
                except (ValueError, AttributeError):
                    issued_amount_value = 0.0

            # Проверяем, является ли обязательство залоговым
            # Ищем упоминания залога в блоке обязательства
            is_collateral_obligation = False
            collateral_keywords = [
                r"залог",
                r"договор\s+залога",
                r"подтверждается\s+договором\s+залога",
                r"предоставил\s+в\s+залог",
                r"предоставляет\s+в\s+залог"
            ]
            for keyword in collateral_keywords:
                if re.search(keyword, block_text, re.IGNORECASE):
                    is_collateral_obligation = True
                    logger.debug(f"Обязательство {obligation_num} определено как залоговое")
                    break

            # Если обязательство залоговое, извлекаем и суммируем неустойки
            penalty0071 = None
            penalty0071_value = 0.0
            if is_collateral_obligation:
                penalty_patterns = [
                    # Паттерн 1: сумма перед "– неустойка" или "— неустойка" или "- неустойка"
                    r"([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*[–—-]\s*неустойка",
                    # Паттерн 2: сумма после "неустойка" и перед "руб."
                    r"неустойка[^0-9]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?",
                    # Паттерн 3: "неустойка" и "в размере" X руб.
                    r"неустойка[^0-9]*?в\s+размере[:\s]*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?",
                    # Паттерн 4: неустойка ... X руб. (более общий)
                    r"неустойка[^.]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?",
                ]

                penalties = []
                found_matches = set()  # Для избежания дубликатов

                for pattern in penalty_patterns:
                    matches = re.finditer(with_money_class(pattern), block_text, re.IGNORECASE)
                    for match in matches:
                        if match.groups():
                            penalty_str = match.group(1).strip()
                            # Проверяем, не добавляли ли мы уже эту сумму
                            if penalty_str not in found_matches:
                                found_matches.add(penalty_str)
                                # Нормализуем сумму (убираем пробелы, заменяем запятую на точку)
                                normalized = penalty_str.replace(' ', '').replace(',', '.')
                                try:
                                    penalty_value = float(normalized)
                                    penalties.append(penalty_value)
                                    logger.debug(f"Найдена неустойка в обязательстве {obligation_num}: {penalty_str} ({penalty_value})")
                                except ValueError:
                                    logger.warning(f"Не удалось преобразовать неустойку в число: {penalty_str}")

                # Суммируем все неустойки
                if penalties:
                    total_penalty = sum(penalties)
                    # Форматируем сумму: 1499.11 -> "1 499,11"
                    formatted_penalty = f"{total_penalty:,.2f}".replace(',', ' ').replace('.', ',')
                    penalty0071 = formatted_penalty
                    penalty0071_value = total_penalty
                    logger.debug(f"Сумма неустоек в залоговом обязательстве {obligation_num}: {penalty0071} руб.")

            detected_type = self.detect_obligation_type(block_text, num_for_type)
            obligation = {
                'id': f'obligation_{obligation_num}',
                'contractNumber': contract_number,
                'contractDate': contract_date,
                'obligationType': detected_type,
                'amount': obligation_amount,
                'amountValue': obligation_amount_value,
                'issuedAmount': issued_amount if issued_amount else None,
                'issuedAmountValue': issued_amount_value,
                'isCollateral': is_collateral_obligation,
                'penalty0071': penalty0071,
                'penalty0071Value': penalty0071_value
            }

            obligations.append(obligation)
            logger.debug(f"Создано обязательство {obligation_num}: {obligation}")

    def _parse_obligations_fallback(self, extracted_fields, text, obligations):
        """Фолбэк-разбор обязательств гибкими паттернами, когда блоки «Обязательство N:» не найдены. Аппендит в obligations (по ссылке). Вынесено из extract_obligations."""
        logger.debug("Блоки 'Обязательство X:' не найдены, используем альтернативные паттерны")

        # Ищем паттерны для обязательств - более гибкие
        obligation_patterns = [
            # Паттерн 0: "Требование № 1 по кредитному договору №XXXXX ... от DD.MM.YYYY"
            r'Требовани[ея]\s*№\s*\d+\s+по\s+кредитному\s+договору\s+№\s*([A-Za-zА-ЯЁ0-9./-]+)(?:[^\n]{0,200}?\s+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4}))?',
            # Паттерн 0: «кредитный договор от DATE № NOMER» и «договор поручительства от DATE № NOMER» (приоритет)
            r'кредитный\s+договор\s+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+№\s*([0-9А-ЯЁa-z/\-]+?)(?=\s|,|$|\.)',
            r'договор\s+поручительства\s+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+№\s*([0-9А-ЯЁa-z/\-]+?)(?=\s|,|$|\.)',
            # Паттерн 0.1: эмиссионный контракт №
            r'эмиссионный\s+контракт[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            r'эмисионного\s+контракта[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 0.2: Договор займа № / Договоров займа №
            r'Договор\s+займа[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            r'Договоров\s+займа[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 0.3: договор потребительского кредита №
            r'договор\s+потребительского\s+кредита[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 1: общий паттерн для кредитных договоров (с буквами)
            r'кредитный\s+договор[:\s]*от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)',
            # Паттерн 2: общий паттерн для кредитных договоров без даты (с буквами)
            r'кредитный\s+договор[:\s]*от\s+Не\s+указана[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)',
            # Паттерн 3: договор поручительства от [104] № [114]
            r'договор\s+поручительства[:\s]*от\s+\[104\]\s*№\s*\[114\]',
            # Паттерн 4: договор №123 от 01.01.2024 (с буквами)
            r'договор[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 5: кредитный договор №123 от 01.01.2024 (с буквами)
            r'кредитный\s+договор[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 6: договор займа №123 от 01.01.2024 (с буквами)
            r'договор\s+займа[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 8: Обязательство 1: договор №123 от 01.01.2024 (с буквами)
            r'обязательство\s+\d+[:\s]*[^.]*?договор[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 9: Обязательство 1: кредитный договор №123 от 01.01.2024 (с буквами)
            r'обязательство\s+\d+[:\s]*[^.]*?кредитный\s+договор[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 10: Обязательство 1: договор займа №123 от 01.01.2024 (с буквами)
            r'обязательство\s+\d+[:\s]*[^.]*?договор\s+займа[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 11: Обязательство 1: займ №123 от 01.01.2024 (с буквами)
            r'обязательство\s+\d+[:\s]*[^.]*?займ[:\s]*№?\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 11.1: "Банк и ФИО заключили Соглашение ... номер № XXXXX"
            r'(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+г\.\s+[^.\n]{0,200}?заключили\s+Соглашение[^.\n]{0,300}?номер\s+№\s*([A-Za-zА-ЯЁ0-9/-]+)',
            # Паттерн 11.2: общий вариант "заключили .* (договор|соглашение) ... номер № XXXXX"
            r'(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+г\.[^.\n]{0,200}?заключили[^.\n]{0,200}?(?:договор|соглашение)[^.\n]{0,200}?номер\s+№\s*([A-Za-zА-ЯЁ0-9/-]+)',
            # Паттерн 11.3: "Между ООО МФК ... и должником заключен договор займа № 107977878 от 2024-08-10 года"
            r'между\s+[^.\n]{0,200}?и\s+[^.\n]{0,200}?заключен\s+договор\s+займа\s+№\s*([A-Za-zА-ЯЁ0-9/-]+)[^.\n]{0,100}?от\s+(\d{4}-\d{2}-\d{2})',
            # Паттерн 17: Обязательство №5 с конкретным номером (с буквами)
            r'Обязательство\s*№\s*5[^.]*?кредитный\s+договор[^.]*?№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
            # Паттерн 18: Обязательство №5 с датой [104] (с буквами)
            r'Обязательство\s*№\s*5[^.]*?(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s*\[104\][^.]*?кредитный\s+договор[^.]*?№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)',
            # Паттерн 19: Простой поиск Обязательство №5 (с буквами)
            r'Обязательство\s*№\s*5[^.]*?(\d{1,2}[.,]\d{1,2}[.,]\d{4})[^.]*?№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)',
            # Паттерн 23: поиск всех кредитных договоров в тексте акта (с буквами)
            r'кредитный\s+договор[:\s]*от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})[:\s]*№\s*([A-Za-zА-ЯЁ0-9/-]+?)(?=\s|$|,|\.|;|:|от\s+\d|\(|\)|\[|\n)',
            # Паттерн 24: поиск договоров поручительства
            r'договор\s+поручительства[:\s]*от\s+\[104\]\s*№\s*\[114\]',
            # Общий слой по реестру видов основания (`claim_basis`). Стоит
            # ПОСЛЕДНИМ и ничего не вытесняет: совпадения всех паттернов
            # складываются, дубликаты снимает `_dedupe_obligations`.
            #
            # Он закрывает виды, которых в списке выше нет вовсе: судебный
            # приказ, исполнительный документ, соглашение о кредитовании. На
            # свежих заявлениях (31.08) именно из-за них девять блоков были
            # пустыми — разбор ждал только кредитный договор.
            general_obligation_pattern(),
        ]

        logger.debug(f"Ищем обязательства в тексте: {text[:500]}...")

        for i, pattern in enumerate(obligation_patterns):
            matches = re.findall(pattern, text, re.IGNORECASE | re.DOTALL)
            logger.debug(f"Паттерн {i+1} найден {len(matches)} совпадений")

            for j, match in enumerate(matches):
                # Обобщённо: что похоже на дату -> contract_date, остальное -> contract_number
                # (без привязки к индексам паттернов).
                if isinstance(match, (tuple, list)):
                    parts = [p for p in match if p and str(p).strip()]
                elif isinstance(match, str) and match.strip():
                    parts = [match]
                else:
                    parts = []
                contract_number = None
                contract_date = None
                for _p in parts:
                    _p = str(_p).strip()
                    if re.match(r'^\d{1,2}[.,]\d{1,2}[.,]\d{4}$|^\d{4}-\d{2}-\d{2}$', _p):
                        if not contract_date:
                            contract_date = self.clean_extracted_value(_p)
                    elif not contract_number:
                        contract_number = self.clean_extracted_value(_p)
                if contract_number and not contract_date:
                    contract_date = self.find_date_near_contract(text, contract_number)

                if contract_number and self._is_valid_contract_number(contract_number):
                    obligation = {
                        'id': f"obligation_{i}_{j}",
                        'contractNumber': contract_number.strip(),
                        'contractDate': (contract_date or 'Не указана').strip(),
                        'obligationType': self.detect_obligation_type(text, contract_number)
                    }
                    сумма = self._amount_for_contract(text, contract_number)
                    if сумма:
                        obligation['amount'] = сумма
                    obligations.append(obligation)
                    logger.debug(f"Найдено обязательство: {obligation}")

    def _regenerate_obligations_from_blocks(self, extracted_fields, text, obligations):
        """Доп. поиск обязательств по блокам «Обязательство N:» гибкими паттернами, когда их мало (<5). Аппендит в obligations (по ссылке). Вынесено из extract_obligations."""
        # Ищем блоки "Обязательство X:" в тексте - более гибкий паттерн
        obligation_blocks = re.findall(r'обязательство\s+(\d+)[:\s]*(.*?)(?=обязательство\s+\d+|$)', text, re.IGNORECASE | re.DOTALL)
        logger.debug(f"Найдено блоков обязательств (паттерн 1): {len(obligation_blocks)}")

        # Если не нашли, пробуем другой паттерн
        if not obligation_blocks:
            obligation_blocks = re.findall(r'обязательство\s+(\d+)[:\s]*(.*?)(?=\n\n|\nобязательство|\n[А-Я]|$)', text, re.IGNORECASE | re.DOTALL)
            logger.debug(f"Найдено блоков обязательств (паттерн 2): {len(obligation_blocks)}")

        # Если все еще не нашли, пробуем найти по номерам
        if not obligation_blocks:
            # Ищем все вхождения "Обязательство" в тексте
            obligation_matches = re.findall(r'обязательство\s+(\d+)', text, re.IGNORECASE)
            logger.debug(f"Найдено упоминаний 'Обязательство': {obligation_matches}")

            # Создаем блоки вручную
            for i, num in enumerate(obligation_matches):
                # Ищем текст после "Обязательство X:"
                pattern = rf'обязательство\s+{num}[:\s]*(.*?)(?=обязательство\s+\d+|$)'
                match = re.search(pattern, text, re.IGNORECASE | re.DOTALL)
                if match:
                    obligation_blocks.append((num, match.group(1)))
                    logger.debug(f"Создан блок обязательства {num}: {match.group(1)[:100]}...")

        logger.debug(f"Итого найдено блоков обязательств: {len(obligation_blocks)}")

        for i, (num, block_text) in enumerate(obligation_blocks):
            logger.debug(f"Обрабатываем блок обязательства {num}: {block_text[:200]}...")

            # Ищем номер договора в блоке. Ключевые слова — регистронезависимо
            # (scoped (?i:…)), а КЛАСС НОМЕРА — только заглавные (латиница+кириллица)
            # без глобального IGNORECASE, чтобы не приклеить строчный предлог «о»
            # («№…-2о предоставлении…» «…-2») и при этом ловить латиницу.
            contract_patterns = [
                r'(?i:договор)[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]{3,})',
                r'№\s*([A-ZА-ЯЁ0-9/-]{3,})',
                r'(?i:номер)[:\s]*([A-ZА-ЯЁ0-9/-]{3,})',
                r'(?i:кредитный\s+договор)[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]{3,})',
                r'(?i:договор\s+займа)[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]{3,})',
                r'(?i:договор\s+ссуды)[:\s]*№?\s*([A-ZА-ЯЁ0-9/-]{3,})'
            ]

            contract_number = None
            for pattern in contract_patterns:
                match = re.search(pattern, block_text)
                if match:
                    contract_number = match.group(1).strip()
                    logger.debug(f"Найден номер договора в блоке {num}: {contract_number}")
                    break

            if not contract_number:
                contract_number = f"Договор_{num}"

            if not self._is_valid_contract_number(contract_number):
                continue
            def _obl_key(s):
                return re.sub(r"[а-яё]$", "", (s or "").strip().lower())
            if any(_obl_key(contract_number) == _obl_key(o.get("contractNumber"))
                   for o in obligations):
                continue

            # Ищем дату в блоке - более гибкие паттерны
            date_patterns = [
                r'от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
                r'дата[:\s]*(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
                r'(\d{1,2}[.,]\d{1,2}[.,]\d{4})'
            ]

            contract_date = 'Не указана'
            for pattern in date_patterns:
                match = re.search(pattern, block_text, re.IGNORECASE)
                if match:
                    contract_date = match.group(1).strip()
                    logger.debug(f"Найдена дата в блоке {num}: {contract_date}")
                    break

            # Определяем тип обязательства
            obligation_type = 'Кредитный договор'
            if 'залог' in block_text.lower():
                obligation_type = 'Договор залога'
            elif 'займ' in block_text.lower():
                obligation_type = 'Договор займа'
            elif 'ссуд' in block_text.lower():
                obligation_type = 'Договор ссуды'
            elif 'кредит' in block_text.lower():
                obligation_type = 'Кредитный договор'

            obligation = {
                'id': f"obligation_block_{num}",
                'contractNumber': contract_number,
                'contractDate': contract_date,
                'obligationType': obligation_type
            }
            obligations.append(obligation)
            logger.debug(f"Найдено обязательство из блока {num}: {obligation}")

    _RU_MONTHS = {
        "январ": 1, "феврал": 2, "март": 3, "апрел": 4, "ма": 5, "июн": 6,
        "июл": 7, "август": 8, "сентябр": 9, "октябр": 10, "ноябр": 11, "декабр": 12,
    }

    def _normalize_obl_date(self, s):
        """«21 сентября 2023 г.» / «17.02.2023» «17.02.2023» (или None)."""
        if not s:
            return None
        import calendar

        s = s.strip()
        # ISO: «договор займа № 107977878 ОТ 2024-08-10 года» — так пишет часть
        # МФО. Паттерн основания (`claim_basis.CONTRACT_DATE`) этот вид ловит,
        # а нормализация его не знала, и дата карточки уходила как «Не указана»
        # (свежие-33, свежие-34).
        m = re.match(r"(\d{4})-(\d{1,2})-(\d{1,2})(?!\d|[.,]\d)", s)
        if m:
            y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
            if 1 <= mo <= 12 and 1900 <= y <= 2100 and 1 <= d <= calendar.monthrange(y, mo)[1]:
                return f"{d:02d}.{mo:02d}.{y}"
            return None
        m = re.match(r"(\d{1,2})[.,](\d{1,2})[.,](\d{4})(?!\d|[.,]\d)", s)
        if m:
            d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
            if 1 <= mo <= 12 and 1900 <= y <= 2100 and 1 <= d <= calendar.monthrange(y, mo)[1]:
                return f"{d:02d}.{mo:02d}.{y}"
            return None
        m = re.match(r'[«"“]?\s*(\d{1,2})\s*[»"”]?\s+([а-яё]+)\s+(\d{4})(?!\d|[.,]\d)', s, re.IGNORECASE)
        if m:
            d, word, y = int(m.group(1)), m.group(2).lower(), int(m.group(3))
            mo = next((v for k, v in self._RU_MONTHS.items() if word.startswith(k)), None)
            if mo and 1900 <= y <= 2100 and 1 <= d <= calendar.monthrange(y, mo)[1]:
                return f"{d:02d}.{mo:02d}.{y}"
        return None

    @staticmethod
    def _entity_words(name):
        """Значимые слова наименования (без орг-формы/кавычек) для сравнения сторон."""
        s = (name or "").lower()
        s = re.sub(r"[«»\"'(),.]", " ", s)
        s = re.sub(
            r"\b(ооо|оао|зао|пао|ао|общество|с|ограниченной|ответственностью|"
            r"гмбх|gmbh|публичное|акционерное|компания|фирма|имени)\b", " ", s)
        return [w for w in s.split() if len(w) >= 3]

    @staticmethod
    def _stem_match(a, b):
        """Совпадение слов по основе (первые 5 букв) — устойчиво к падежам
        («БАЗОВ» «БАЗОВЫМ», «ГЕОРГИЙ» «ГЕОРГИЕМ»)."""
        return len(a) >= 4 and len(b) >= 4 and a[:5] == b[:5]

    def _debtor_is_borrower(self, text, debtor_words):
        """True, если должник = ЗАЁМЩИК документа (или «(далее – Заёмщик)» нет).
        False — если заёмщик ОТЛИЧАЕТСЯ от должника (должник — поручитель)."""
        if not debtor_words:
            return True
        m = re.search(r"\(\s*далее[^)]{0,40}?за[ёе]мщик", text, re.IGNORECASE)
        if not m:
            return True
        seg = re.sub(r"\s+", " ", text[max(0, m.start() - 70): m.start()])
        bw = self._entity_words(seg)
        if not bw:
            return True
        matched = sum(1 for d in debtor_words
                      if any(self._stem_match(d, b) for b in bw))
        return matched >= max(1, len(debtor_words) - 1)

    def _is_surety_bankruptcy(self, text, debtor_name):
        """True, если должник — ПОРУЧИТЕЛЬ (заёмщик документа ≠ должник)."""
        return not self._debtor_is_borrower(text, self._entity_words(debtor_name))

    def _declared_debtor_words(self, text):
        """Слова наименования должника из ОБЪЯВЛЕНИЯ в тексте: «<Наименование> …
        (далее – …Должник/Заёмщик/Поручитель…)». Надёжнее переданного debtorName
        (тот на момент разбора обязательств бывает мусорным/обрезанным). Нужно для
        пер-договорной проверки заёмщика. None — если объявления нет."""
        m = re.search(
            r"«([^»]{2,70})»[^«»]{0,90}?\(\s*далее[^)]{0,60}?должник",
            text, re.IGNORECASE)
        if not m:
            return None
        return self._entity_words(m.group(1)) or None

    def _extract_obligations_primary(self, text, debtor_name=None, debtor_is_borrower=None,
                                     creditor_name=None):
        """Чистое извлечение обязательств по канону «<тип договора> … №NUM … от DATE».
        Поддерживает: слова между типом и №, номера с буквами, даты прописью.
        Отсекает «объявление о банкротстве»/«судебный приказ».

        ВАЖНО (заявления о банкротстве поручителя): кредитный договор/соглашение
        берём в обязательства, только если ЗАЁМЩИК = должник; если заёмщик другой
        (напр. кредит на иное ЮЛ, а должник лишь поручитель) — кредитный пропускаем.
        Договоры поручительства (они на должника) берём всегда. Признак
        debtor_is_borrower считается на ПОЛНОМ тексте (передаётся снаружи)."""
        debtor_words = self._entity_words(debtor_name)
        # СТРУКТУРНЫЙ режим (правило: у обязательства только договор берём его; договор
        # + договор поручительства берём поручительство) включаем ТОЛЬКО для интра-
        # групповых заявлений, где должник объявлен И ЗАЁМЩИКОМ, И ПОРУЧИТЕЛЕМ
        # («(далее – Заемщик, Поручитель, Должник)» — Перспектива/Форте): там у части
        # кредитов заёмщик — другая компания группы (должник по ним лишь поручитель), и
        # такие кредиты идут В ПАРЕ с договором поручительства. В обычных заявлениях
        # (потреб-кредит, один должник) этого нет — режим прежний, типы/номера не трогаем.
        _declared = self._declared_debtor_words(text)
        gate_strict = _declared is not None and bool(re.search(
            r"\(\s*далее[^)]*поручител[^)]*должник|\(\s*далее[^)]*должник[^)]*поручител",
            text, re.IGNORECASE))
        covered_credits = set()  # номера кредитов, покрытых договором поручительства (липко)
        # Если должник — ПОРУЧИТЕЛЬ (заёмщик документа ≠ должник), кредитные (на
        # заёмщика) исключаем, оставляем поручительства (на должника).
        if debtor_is_borrower is None:
            debtor_is_borrower = self._debtor_is_borrower(text, debtor_words)
        # ISO-вид «от 2024-08-10 года» пишет часть МФО (свежие-33, свежие-34).
        # Без него дата карточки уходила как «Не указана», хотя документ её
        # называет прямо при номере.
        _date = (r'[0-3]?\d[.,][01]?\d[.,]\d{4}|\d{4}-[01]?\d-[0-3]?\d'
                 r'|[«"“]?\s*[0-3]?\d\s*[»"”]?\s+[а-яё]+\s+\d{4}')
        rx = re.compile(
            # Граница слова обязательна: без неё «займ» совпадает ВНУТРИ
            # названий МФО («ЭкваЗАЙМ», «ТурбоЗАЙМ»), и в номер договора
            # попадает почтовый индекс из адреса кредитора (корпус-47).
            r"\b((?:договор\w*\s+)?кредитн\w+\s+карт\w*|кредитн\w+\s+договор\w*|"
            r"договор\w*\s+потребительск\w+\s+кредит\w*|"
            r"потребительск\w+\s+кредит\w*|договор\w*\s+займа?|займ\w*|"
            r"договор\w*\s*поручительств\w*|эмиссионн\w+\s+контракт\w*|"
            r"договор\w*\s+ипотек\w*|кредитн\w+\s+соглашени\w*|"
            # Кредитные линии/рамочные (Т-Банк и др.): «Рамочный договор о предоставлении
            # кредитов», «Договор (невозобновляемой) кредитной линии». Тип «Кредитный
            # договор». Требуем «договор/рамочный» перед «кредитн… лини…», чтобы не ловить
            # описательные «предоставить кредитную линию» без номера. Берутся только если
            # ЗАЁМЩИК = должник (пер-договорная проверка стороны для интра-групповых).
            r"рамочн\w+\s+договор\w*\s+о\s+предоставлени\w+\s+кредит\w*|"
            r"договор\w*\s+невозобновляем\w+\s+кредитн\w+\s+лини\w*)"
            # Номер бывает БЕЗ «№», прямо за словом-типом: «По кредитному
            # договору 108834095, в отношении Должника выдан исполнительный
            # документ № 2-102/2018» (Банк Русский Стандарт, три заявления).
            # Ветка с «№» разрешает разрыв до 80 знаков и потому перепрыгивала
            # через свой безномерной номер к «№» ЧУЖОГО документа — в карточку
            # шёл номер судебного дела. Голая ветка стоит ПЕРВОЙ и требует
            # цифру сразу за пробелом, иначе прыжок к чужому «№» повторится.
            r"(?:\s+(?=\d)|[^№\n]{0,80}?№\s*)"
            # Открывающая скобка — такой же конец номера, как пробел и запятая:
            # «№6168086464-23-5П02(далее – Договор поручительства)» идёт БЕЗ
            # пробела, и без «(» в границе номер не кончался нигде — совпадения
            # не было вовсе, а с ним пропадало и само обязательство (корпус-28).
            # ⚠️ Скобка — граница, ТОЛЬКО если за ней не цифра: «№
            # 2431453618(10551861421)» — это ОДИН договор, записанный двумя
            # номерами (Совкомбанк), и там скобка номер не заканчивает
            # (свежие-19, свежие-21).
            # Точка — тоже граница только ПЕРЕД не-цифрой: «Договор
            # потребительского кредита № ВДРСТ-1/С/17.644» несёт точку ВНУТРИ
            # номера, и ленивый поиск обрывал его на «ВДРСТ-1/С/17» (свежие-30).
            r"([A-Za-zА-ЯЁ0-9/.\-]{3,40}?)"
            r"(?=\s*от\s+\d|[\s,;)\]]|\.(?!\d)|\((?!\d)|$)"
            r"(?:[^.\n]{0,40}?от\s+(" + _date + r"))?",
            re.IGNORECASE,
        )
        # Единственность проверяется по РАЗНЫМ датам: одну и ту же фразу
        # документ может повторить, и это не делает выбор гаданием.
        _prose = {m.group(1) for m in _CONCLUDED_PROSE_RE.finditer(text)}
        prose_date = self._normalize_obl_date(_prose.pop()) if len(_prose) == 1 else None
        res, by_num = [], {}
        for m in rx.finditer(text):
            kind = m.group(1).lower()
            num = (m.group(2) or "").strip(" .,;")
            if num.endswith(("-", "/")):
                cont = re.match(r"\s+([0-9]*[A-Za-zА-ЯЁ][0-9A-Za-zА-ЯЁ]*)",
                                text[m.end(2):m.end(2) + 20])
                if cont:
                    num += cont.group(1)
            if num.endswith("о") and re.match(r"\s+[а-яё]{3,}", text[m.end(2):m.end(2) + 10]):
                num = num[:-1]
            ctx = text[max(0, m.start() - 30):m.start()].lower()
            if "объявлен" in ctx or ("судебн" in ctx and "приказ" in ctx):
                continue
            wnd = text[max(0, m.start() - 40):m.end() + 110].lower()
            if "уступк" in wnd or "цесси" in wnd:
                continue
            if not self._is_valid_contract_number(num):
                continue
            if re.search(r"([A-Za-zА-Яа-яЁё])\1{2,}", num):
                continue
            is_surety = "поручит" in kind
            # Правило (общее): договор поручителя берём всегда; кредит берём, ТОЛЬКО если
            # его заёмщик = должник. Заёмщик конкретного договора указан явно перед
            # «…заключ…»: «между Банком и <заёмщик> заключен <кредит> №…» / «<заёмщик>
            # (далее – Заемщик) заключено <кредит> №…». Если заёмщик — иное лицо (кредит
            # на другую компанию группы, а должник лишь поручитель) — кредит пропускаем,
            # берём отдельный договор поручительства. Так: Перспектива её Договор-1
            # (заёмщик=Перспектива, без поручителя) берём + 7 поручительств; Альфа/Форте
            # кредиты на «Форте Хоум/Металс» (заёмщик≠должник) отсекаем, остаются
            # поручительства. Имя должника — из объявления (надёжно), сравнение строгое
            # (полное совпадение наименования, а не общее «Форте»).
            if not is_surety:
                if gate_strict:
                    tail = text[m.end(): m.end() + 1500]
                    nxt = re.search(
                        r"(?:кредитн\w+\s+договор|кредитн\w+\s+соглашени|"
                        r"рамочн\w+\s+договор\w*\s+о\s+предоставлени\w+\s+кредит|"
                        r"договор\w*\s+невозобновляем\w+\s+кредитн\w+\s+лини)[^№\n]{0,80}№",
                        tail, re.IGNORECASE)
                    block = tail[:nxt.start()] if nxt else tail
                    if re.search(r"договор\w*\s+поручительств\w*[^№\n]{0,60}№", block, re.IGNORECASE):
                        covered_credits.add(num)
                        continue
                    # Липкое покрытие: этот номер уже был покрыт поручителем в другом своём
                    # вхождении (договорная часть идёт раньше сжатого списка приложений).
                    if num in covered_credits:
                        continue
                elif debtor_words and not debtor_is_borrower:
                    # Прежнее поведение (не интра-групповое): должник — поручитель
                    # чужие кредиты не берём, поручительства берём.
                    continue
            date = self._normalize_obl_date(m.group(3))
            if not date:
                # Номер мог встречаться дважды (тело без даты + просительная с датой) —
                # ищем «<num> … от DATE» по ВСЕМУ тексту.
                dm = re.search(
                    re.escape(num) + r"[^.\n]{0,40}?от\s+(" + _date + r")",
                    text, re.IGNORECASE,
                )
                if dm:
                    date = self._normalize_obl_date(dm.group(1))
            if not date:
                pre = text[max(0, m.start() - 200):m.start()]
                if re.search(r"заключ\w*\s*$", pre):
                    # ⚠️ Берём последнюю дату перед «заключен» — и ею может
                    # оказаться дата НОРМАТИВНОГО АКТА: «ст. 213.5
                    # Федерального закона от 26.10.2002 N 127-ФЗ … Между
                    # Банком и должником заключен договор займа № X». Дыра
                    # была здесь и до лесенки с find_date_near_contract.
                    смещение = max(0, m.start() - 200)
                    bm = [с for с in re.finditer(r"(" + _date + r")", pre)
                          if not date_in_law_context(text, смещение + с.start(1),
                                                     смещение + с.end(1))]
                    if bm:
                        date = self._normalize_obl_date(bm[-1].group(1))
            if not date:
                dm2 = re.search(
                    r"от\s+(" + _date + r")\s*№?\s*" + re.escape(num),
                    text, re.IGNORECASE,
                )
                if dm2:
                    date = self._normalize_obl_date(dm2.group(1))
            if not date and prose_date:
                date = prose_date
            if not date and len(_prose) < 2:
                # Последняя лесенка: дата названа в НАЧАЛЕ своего предложения,
                # а номер — в следующем. «25.01.2022 г. Банк и ДЖАИЕВ …
                # заключили Соглашение о кредитовании на получение Кредитной
                # карты. Данному Соглашению был присвоен номер № PILCAUEJ…»
                # (свежие-32, форма Альфа-Банка). Проверки «кто ближе»,
                # «не дата закона» и «не за чужим №» уже живут в
                # find_date_near_contract, своих тут не изобретаем.
                #
                # ⚠️ ГЕЙТ НА НЕОДНОЗНАЧНОСТЬ ОБЯЗАТЕЛЕН. Когда в документе
                # ДВЕ РАЗНЫЕ фразы о заключении, выбор даты — гадание, и
                # решение по корпусу: оставлять пусто (сторож —
                # test_дата_прозой_при_нескольких_фразах_не_гадаем). Лесенка
                # это правило чуть не отменила: она брала ближайшую дату.
                date = self._normalize_obl_date(
                    self.find_date_near_contract(text, num))
            typ = ("Кредитная карта" if "карт" in kind
                   else "Кредитный договор" if "кредит" in kind
                   else "Договор займа" if "займ" in kind
                   else "Договор поручительства" if "поручит" in kind
                   else "Кредитная карта" if "эмиссион" in kind
                   else "Договор ипотеки" if "ипотек" in kind
                   else "Договор")
            if num in by_num:
                if date and by_num[num]["contractDate"] == "Не указана":
                    by_num[num]["contractDate"] = date
                continue
            obj = {
                "id": f"obligation_p_{len(res)}",
                "contractNumber": num,
                "contractDate": date or "Не указана",
                "obligationType": typ,
            }
            # Канон суммы не искал вовсе, и карточка уходила на форму без неё —
            # юрист видел договор без долга. Якорем служит САМ номер, поэтому
            # сумма соседнего обязательства подставиться не может; когда фразы
            # нет, поле просто отсутствует, а не становится выдуманным «0,00».
            сумма = self._amount_for_contract(text, num)
            if сумма:
                obj["amount"] = сумма
            by_num[num] = obj
            res.append(obj)

        # Поручительство без номера идёт ОТДЕЛЬНЫМ проходом: оно на должника,
        # поэтому проверки стороны к нему не применяются (см. правило выше —
        # договор поручителя берём всегда). Дата, уже занятая нумерованной
        # карточкой поручительства, пропускается: это то же обязательство,
        # названное дважды. Замер по корпусу: такая запись одна на 101 документ.
        занятые = {о["contractDate"] for о in res
                   if "поручит" in о["obligationType"].lower()}
        for m in _SURETY_NO_NUM_RE.finditer(text):
            дата = self._normalize_obl_date(m.group(1))
            if not дата or дата in занятые:
                continue
            занятые.add(дата)
            res.append({
                "id": f"obligation_p_{len(res)}",
                "contractNumber": "",
                "contractDate": дата,
                "obligationType": "Договор поручительства",
            })

        # Обязательство ОДНО, а сумма по его номеру не названа: заявление пишет
        # долг общей фразой «образовалась задолженность в размере X руб.» и
        # номер при ней не повторяет (корпус-28 — поручитель отвечает за весь
        # долг заёмщика). Единственность обязательна с ОБЕИХ сторон: одна
        # карточка и одна сумма в тексте, иначе это выбор наугад, а
        # выдуманная сумма хуже пустого поля.
        if len(res) == 1 and not res[0].get("amount"):
            суммы = {self.normalize_amount_value(m.group(1))
                     for m in re.finditer(_AMOUNT_PATTERNS[0], text, re.IGNORECASE)}
            if len(суммы) == 1:
                res[0]["amount"] = суммы.pop()
        return res

    def _extract_obligations_table(self, text, debtor_is_borrower=True):
        """Табличный формат (МТС-Банк и т.п.): столбец «Номер договора» со
        строками «<НОМЕР> от <ДАТА>». Номер не предварён словом-типом и содержит
        слэши (0004491788/13/06/24), поэтому ни канонический экстрактор, ни старый
        fallback (берёт только чисто цифровые) его не видят. Гейт — заголовок
        таблицы «Номер договора». Тип берём на уровне документа (фраза «кредитным
        договорам» Кредитный договор). Кредитные берём, только если должник —
        заёмщик (этот формат и есть кредит на должника)."""
        if not text or not re.search(r"номер\s+договора", text, re.IGNORECASE):
            return []
        if not debtor_is_borrower:
            return []
        typ = ("Кредитная карта" if re.search(r"кредитн\w+\s+карт", text, re.I)
               else "Кредитный договор" if re.search(r"кредитн\w+\s+договор", text, re.I)
               else "Договор займа" if re.search(r"договор\w*\s+займа|\bзайм", text, re.I)
               else "Договор")
        _date = r"[0-3]?\d[.,][01]?\d[.,]\d{4}"
        res, by_num = [], {}
        for m in re.finditer(
            r"(?:№\s*)?([0-9A-ZА-ЯЁ][0-9A-ZА-ЯЁ/.\-]{4,39})\s+от\s*\n?\s*(" + _date + r")",
            text, re.IGNORECASE,
        ):
            num = m.group(1).strip(" .,;/")
            # Номер договора всегда содержит цифру (отсекает слова-ложные срабат.
            # «закона от 26.10.2002» из-за IGNORECASE по буквенному классу).
            if not re.search(r"\d", num):
                continue
            if not self._is_valid_contract_number(num):
                continue
            if num.isdigit() and len(num) >= 15:  # расчётный/корр. счёт, не договор
                continue
            ctx = text[max(0, m.start() - 40):m.start()].lower()
            if any(w in ctx for w in ("дело", "закон", "приказ", "пошлин",
                                      "поручени", "счет", "счёт")):
                continue
            date = self._normalize_obl_date(m.group(2))
            if num in by_num:
                if date and by_num[num]["contractDate"] == "Не указана":
                    by_num[num]["contractDate"] = date
                continue
            obj = {
                "id": f"obligation_t_{len(res)}",
                "contractNumber": num,
                "contractDate": date or "Не указана",
                "obligationType": typ,
            }
            by_num[num] = obj
            res.append(obj)
        return res

    # Перечень долгов в заявлении САМОБАНКРОТА: нумерованный список
    # «N. <КРЕДИТОР>. Задолженность по кредитному договору от DD.MM.YYYY г. на
    # сумму X рублей.» Номера договора в таком перечне обычно нет вовсе — банк
    # его не называет, гражданин переписывает из кредитной истории. Именно
    # поэтому канонический экстрактор («<тип> №NUM от DATE») здесь молчал, и в
    # блоке «Обязательства» не появлялось ни одной строки.
    _SB_OBL_RE = re.compile(
        r"по\s+(?P<kind>кредитн\w+\s+договор\w*|договор\w*\s+займа|договор\w*\s+поручительства"
        r"|кредитн\w+\s+карт\w*|договор\w*\s+ипотеки)"
        r"(?:\s*№\s*(?P<num>[0-9A-ZА-ЯЁ][0-9A-ZА-ЯЁ/.\-]{3,39}))?"
        r"\s*от\s*(?P<date>[0-3]?\d[.,][01]?\d[.,]\d{4})\s*г?\.?"
        r"[^.\n]{0,80}?(?:на\s+сумму|составляет)\s*(?P<amount>\d[\d   ]*(?:[.,]\d{1,2})?)",
        re.IGNORECASE,
    )
    # Гейт: перечень существует только там, где долг описан этой формулой.
    _SB_OBL_GATE = re.compile(r"задолженност\w*\s+по\s+кредитн\w+\s+договор", re.IGNORECASE)

    def _extract_obligations_self_bankruptcy(self, text, detect_text=None):
        """Обязательства из перечня долгов заявления самобанкрота.

        Возвращает [] на любом другом документе: гейт — детектор самобанкротства
        плюс сама формулировка «Задолженность по кредитному договору …».
        Номер договора необязателен (в таком перечне его чаще нет) — это
        нормально: в акте маркер номера пустой и зачищается вместе с «№».

        `detect_text` — ПОЛНЫЙ текст для детектора: `extract_obligations` режет
        текст по слову «заявление», а приметы самобанкротства (шапка «Должник:»
        первым, заголовок «заявление гражданина») стоят до этого места, и на
        обрезке детектор молчит.
        """
        if not text or not self._SB_OBL_GATE.search(text):
            return []
        try:
            if not self._detect_self_bankruptcy(detect_text or text):
                return []
        except Exception:  # детектор не должен ронять извлечение
            logger.warning("Детектор самобанкротства отказал", exc_info=True)
            return []

        res = []
        for m in self._SB_OBL_RE.finditer(text):
            kind = (m.group("kind") or "").lower()
            typ = ("Кредитная карта" if "карт" in kind
                   else "Кредитный договор" if "кредит" in kind
                   else "Договор займа" if "займ" in kind
                   else "Договор поручительства" if "поручит" in kind
                   else "Договор ипотеки" if "ипотек" in kind
                   else "Договор")
            date = self._normalize_obl_date(m.group("date"))
            num = (m.group("num") or "").strip(" .,;/")
            amount = self.normalize_amount_value(
                self.money_token_from_capture(m.group("amount")) or "")
            obj = {
                "id": f"obligation_sb_{len(res)}",
                "contractNumber": num,
                "contractDate": date or "Не указана",
                "obligationType": typ,
            }
            if amount:
                obj["amount"] = amount
            res.append(obj)
        if res:
            logger.debug("Самобанкротство: обязательств из перечня долгов — %d", len(res))
        return res

    def extract_obligations(self, text: str, extracted_fields: Optional[Dict[str, str]] = None) -> List[Dict[str, Any]]:
        """
        Извлекает отдельные обязательства из текста
        """
        if extracted_fields is None:
            extracted_fields = {}
        obligations = []
        obligation_patterns = []  # Инициализация на случай альтернативного поиска
        _debtor0 = (extracted_fields.get("debtorName")
                    or extracted_fields.get("applicantName"))
        _debtor_is_borrower = self._debtor_is_borrower(text, self._entity_words(_debtor0))

        # Находим позицию начала заявления (после "Заявление", "Исковое заявление" и т.п.)
        # Обязательства должны извлекаться только после этого места
        statement_keywords = [
            r'заявление',
            r'исковое\s+заявление',
            r'заявление\s+о',
            r'исковое\s+заявление\s+о',
            r'заявление\s+в\s+суд',
            r'исковое\s+заявление\s+в\s+суд'
        ]

        # Полный текст до обрезки: нужен детектору самобанкротства (его приметы
        # стоят в шапке, то есть ДО слова «заявление», по которому режем).
        _text_full = text

        statement_start_pos = 0
        for keyword in statement_keywords:
            match = re.search(keyword, text, re.IGNORECASE)
            if match:
                statement_start_pos = match.end()
                logger.debug(f"Найдено начало заявления после '{match.group(0)}' на позиции {statement_start_pos}")
                break

        # Если нашли начало заявления, обрезаем текст до этой позиции
        # Резать можно ТОЛЬКО по заголовку, то есть по слову в начале документа.
        # Дальше по тексту «заявление» — обычная речь («обращения в суд с
        # заявлением о включении…»), и обрезка по ней отсекает весь корпус
        # документа вместе с договорами.
        #
        # Замер по корпусу: настоящий заголовок стоит на 7% длины (медиана),
        # худший законный случай — 22%, выше 30% нет ни одного. Документы,
        # озаглавленные иначе («Требование»), давали 84% — и теряли ВСЕ
        # обязательства. Порог 40% — вдвое от худшего законного.
        if statement_start_pos > 0 and statement_start_pos <= len(text) * _TITLE_MAX_OFFSET:
            text = text[statement_start_pos:]
            logger.debug(f"Текст обрезан до позиции {statement_start_pos}, длина нового текста: {len(text)}")
        elif statement_start_pos > 0:
            logger.debug(
                f"Обрезка ОТМЕНЕНА: слово-якорь на позиции {statement_start_pos} "
                f"из {len(text)} — это не заголовок, а текст по существу")

        _creditor0 = extracted_fields.get("creditorName")
        if not _debtor_is_borrower:
            primary = self._extract_obligations_primary(
                text, _debtor0, debtor_is_borrower=False, creditor_name=_creditor0)
            if primary:
                return self._dedupe_obligations(primary)

        # Ищем блоки "Обязательство №X" или "Обязательство X:" где X - номер
        # Приоритет: сначала ищем с №, потом без
        obligation_blocks = re.findall(r'Обязательство\s*№\s*(\d+)[:\s]*(.*?)(?=Обязательство\s*№\s*\d+[:\s]*|$)', text, re.DOTALL | re.IGNORECASE)

        if not obligation_blocks:
            # Если не нашли с №, ищем без №
            obligation_blocks = re.findall(r'Обязательство\s+(\d+)[:\s]*(.*?)(?=Обязательство\s+\d+[:\s]*|$)', text, re.DOTALL | re.IGNORECASE)

        logger.debug(f"Найдено блоков обязательств: {len(obligation_blocks)}")

        # Разбор блоков «Обязательство N:»
        self._parse_obligation_blocks(extracted_fields, text, obligations, obligation_blocks)

        if not obligations:
            primary = self._extract_obligations_primary(
                text, _debtor0, debtor_is_borrower=_debtor_is_borrower, creditor_name=_creditor0)
            if primary:
                obligations.extend(primary)
            else:
                # Табличный формат «Номер договора | … | RUR» (МТС-Банк и т.п.) —
                # номер голый, без слова-типа; обычные паттерны его не видят.
                table = self._extract_obligations_table(text, _debtor_is_borrower)
                if table:
                    obligations.extend(table)
                else:
                    # Перечень долгов самобанкрота: договоры без номеров, канон
                    # и таблица их не видят.
                    self_bk = self._extract_obligations_self_bankruptcy(text, _text_full)
                    if self_bk:
                        obligations.extend(self_bk)
                    else:
                        self._parse_obligations_fallback(extracted_fields, text, obligations)

        unique_obligations = []
        seen_norm: Dict[str, Dict[str, str]] = {}

        for obligation in obligations:
            # Голое «Договор» вида не называет, а в акте вид обязателен.
            # Решение Андрея: такой договор считаем кредитным — в банкротных
            # заявлениях иного вида за голым словом не встречалось.
            if re.fullmatch(r"договор", str(obligation.get("obligationType") or "").strip(),
                            re.IGNORECASE):
                obligation["obligationType"] = "Кредитный договор"
            key = re.sub(r"[\s/\-.]", "", obligation.get("contractNumber", "")).lower()
            if not key:
                # Договор без номера (перечень долгов самобанкрота) — иначе все
                # такие обязательства схлопнулись бы в одно по пустому ключу.
                key = "б/н:{}/{}".format(obligation.get("contractDate", ""),
                                         obligation.get("obligationType", ""))
            if key not in seen_norm:
                seen_norm[key] = obligation
                unique_obligations.append(obligation)
            else:
                prev = seen_norm[key]
                if (prev.get("contractDate") in (None, "", "Не указана")
                        and obligation.get("contractDate") not in (None, "", "Не указана")):
                    prev["contractDate"] = obligation["contractDate"]
                logger.debug(f"Пропускаем дубль-вариант: {obligation['contractNumber']}")

        obligations = unique_obligations

        # Договоры поручительства НЕ удаляем: если они присутствуют в заявлении, должны отображаться и подставляться в акты.

        # Если не нашли обязательства, создаем из найденных данных
        if not obligations:
            # Ищем номера договоров и даты в тексте
            contract_number_patterns = [
                r'задолженности?\s+по\s+договор[ау]\s+займа?\s+№\s*([А-ЯЁ0-9/\s-]{3,})',
                r'договор[:\s]*№?\s*([А-ЯЁ0-9/-]{3,})',
                r'номер договора[:\s]*([А-ЯЁ0-9/-]{3,})',
                r'№\s*([А-ЯЁ0-9/-]{3,})',
            ]

            contract_date_patterns = [
                r'от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})',
                r'дата[:\s]*(\d{1,2}[.,]\d{1,2}[.,]\d{4})'
            ]
            num_to_date = {}
            num_order = []
            for pattern in contract_number_patterns:
                for match in re.finditer(pattern, text, re.IGNORECASE):
                    num = match.group(1).strip()
                    if not num or len(num) < 3:
                        continue
                    # Отфильтровываем номера судебных приказов: "судебный приказ № ..."
                    start = match.start(1)
                    context = text[max(0, start - 40):start].lower()
                    if "судебный" in context and "приказ" in context:
                        continue
                    # Исключаем платёжные поручения и госпошлину — это не договоры.
                    if any(w in context for w in ("поручение", "пошлин", "платёжн", "платежн", "квитанц")):
                        continue

                    id_context = text[max(0, start - 75):start].lower()
                    if any(w in id_context for w in (
                            "паспорт", "свидетельств", "серия", "серии",
                            "снилс", "актовая запись", "удостоверени")):
                        continue
                    local = text[match.end(1): match.end(1) + 90]
                    dm = re.search(r'(?:от|заключ\w+)\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})', local, re.IGNORECASE)
                    date = dm.group(1).strip() if dm else None
                    if num not in num_to_date:
                        num_order.append(num)
                        num_to_date[num] = date
                    elif date and not num_to_date[num]:
                        num_to_date[num] = date

            # Создаем обязательства из найденных данных - фильтруем мусор
            valid_contracts = []
            for num in num_order:
                num_clean = (num or '').strip()
                # Отбрасываем явно мусорные и технические номера (счета, корр.счета и т.п.)
                if not self._is_valid_contract_number(num_clean):
                    continue
                # Игнорируем очень длинные чисто цифровые номера (расчетные/корр. счета)
                if num_clean.isdigit() and len(num_clean.replace(' ', '')) >= 15:
                    continue
                if num_clean.isdigit():
                    date = num_to_date.get(num) or 'Не указана'
                    valid_contracts.append((num_clean, date))
                    logger.debug(f"Валидный номер договора: {num_clean} (дата: {date})")

            # Ограничиваем до 5 обязательств
            for i, (num, date) in enumerate(valid_contracts[:5]):
                obl_type = self.detect_obligation_type(text, num)

                if obl_type == "Договор":
                    logger.debug(f"Отсев fallback-обязательства №{num}: тип «Договор» без кредитного контекста")
                    continue
                obligation = {
                    'id': f"obligation_fallback_{i}",
                    'contractNumber': num,
                    'contractDate': date,
                    'obligationType': obl_type
                }
                obligations.append(obligation)
                logger.debug(f"Создано обязательство из полей: {obligation}")

        # Дополнительно ищем обязательства по блокам "Обязательство X:"
        if not obligations or len(obligations) < 5:
            # Доп. поиск обязательств по блокам
            self._regenerate_obligations_from_blocks(extracted_fields, text, obligations)
        obligations = self._dedupe_obligations(obligations)
        obligations = self._drop_tail_only_numbers(text, obligations)
        obligations = self._drop_judicial_about_contract(text, obligations)
        logger.debug(f"Всего найдено обязательств: {len(obligations)}")
        return obligations

    def _drop_tail_only_numbers(self, text: str,
                                obligations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Убирает номера, встречающиеся ТОЛЬКО в хвосте, если тело объявило свой договор.

        корпус-5 называет ОДИН долг двумя номерами: тело — «кредитного
        договора № 67177 (далее по тексту - Кредитный договор)», а приложение
        и платёжные реквизиты — «по кредитному договору № 67164». Вторая
        карточка это тот же долг под внутренним номером банка, а не отдельное
        обязательство.

        Оба условия обязательны. Без них правило выпотрошило бы документы, где
        договор назван ТОЛЬКО в приложении: замер по корпусу показал, что
        корпус-23, корпус-24 и корпус-49 остались бы вовсе без обязательств,
        а корпус-38 потерял бы четыре настоящих кредитных договора. С двумя
        условиями правило срабатывает на ОДНОМ документе из 101 — на том,
        ради которого заведено.
        """
        if len(obligations) < 2:
            return obligations
        позиции = [m.start() for m in _TAIL_MARK_RE.finditer(text)
                   if m.start() > len(text) * _TAIL_MIN_OFFSET]
        if not позиции:
            return obligations
        тело, хвост = text[:min(позиции)], text[min(позиции):]
        if not _CONTRACT_DEFINED_RE.search(тело):
            return obligations
        оставить = []
        for о in obligations:
            ном = (о.get("contractNumber") or "").strip()
            if ном and not ном.startswith("Договор_") and ном not in тело and ном in хвост:
                logger.debug(f"Отсев обязательства №{ном}: номер есть только в хвосте, "
                            f"а тело объявило свой договор")
                continue
            оставить.append(о)
        # Пустой список означал бы, что правило съело документ целиком —
        # тогда прежнее поведение вернее любой догадки.
        return оставить or obligations

    def _drop_judicial_about_contract(self, text: str,
                                      obligations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Убирает карточку судебного акта, если она ПРО договор, уже ставший карточкой.

        свежие-3: «вынесен судебный приказ № 2-5481/2024 о взыскании … задолженности
        по договору займа № 003 83 6 2312250225 от 25.12.2023». Долг ОДИН, номеров
        два: приказ — это акт о взыскании по договору, а не второе обязательство.

        ⚠️ Судебный акт сам по себе — ЗАКОННОЕ основание требования, и широкий
        запрет недопустим: замер по 101 документу показал, что у корпус-62,
        корпус-64, корпус-65, свежие-2, свежие-10, свежие-11, свежие-12 и
        свежие-13 судебный акт — ЕДИНСТВЕННАЯ карточка, а корпус-43 состоит из
        трёх таких. Поэтому оба условия обязательны: договор назван в ТОМ ЖЕ
        предложении и его номер уже есть отдельной карточкой. С ними правило
        срабатывает на ОДНОМ документе из 101 — на том, ради которого заведено.
        """
        if len(obligations) < 2:
            return obligations
        номера = {(о.get("contractNumber") or "").strip() for о in obligations}
        оставить = []
        for о in obligations:
            ном = (о.get("contractNumber") or "").strip()
            if ном and self._is_judicial_about_known_contract(text, ном, номера):
                logger.debug(f"Отсев обязательства №{ном}: судебный акт о взыскании "
                            f"по договору, который уже стал карточкой")
                continue
            оставить.append(о)
        return оставить or obligations

    def _is_judicial_about_known_contract(self, text: str, номер: str,
                                          номера: set) -> bool:
        """Номер принадлежит судебному акту, вынесенному по одному из соседних договоров."""
        for m in re.finditer(re.escape(номер), text):
            перед = text[max(0, m.start() - 120):m.start()]
            if not _JUDICIAL_BEFORE_RE.search(перед):
                continue
            начало = text.rfind("\n", 0, m.start()) + 1
            конец = text.find("\n", m.end())
            предложение = text[начало: len(text) if конец < 0 else конец]
            for сосед in _CONTRACT_NUMBER_IN_LINE_RE.findall(предложение):
                сосед = сосед.strip()
                if сосед != номер and сосед in номера:
                    return True
        return False

    def _is_valid_contract_number(self, num: Optional[str]) -> bool:
        if not num:
            return False
        num_clean = str(num).strip()
        if len(num_clean) < 3:
            return False
        lower = num_clean.lower()
        if lower in {"путем", "подписания", "далее", "договор"}:
            return False
        # Ровно двадцать цифр подряд — это БАНКОВСКИЙ СЧЁТ (длина по правилам ЦБ),
        # а не номер договора: «сумма кредита перечислена Банком на счет … №
        # 40817810164071245613» давала вторую карточку на единственный кредит
        # (свежие-18). Замер по 101 документу: таких номеров один.
        #
        # ⚠️ Проверять ДЛИНОЙ, а не словом «счёт» перед номером: замер показал,
        # что «счет» живёт внутри «Ра-счет задолженности по карте», и правило по
        # слову убивало законный номер кредитной КАРТЫ (свежие-9).
        if len(num_clean) == 20 and num_clean.isdigit():
            return False
        if any(word in lower for word in ["считается", "поручительства", "фз", "а99", "0008008"]):
            return False
        digits_only = re.sub(r"\D", "", num_clean)

        if not digits_only:
            return False
        has_letters = bool(re.search(r"[A-Za-zА-Яа-яЁё]", num_clean))
        # Для чисто цифровых номеров ужесточаем критерий: короткие значения
        # (например, "168") чаще всего не являются номером договора.
        if not has_letters and digits_only == num_clean:
            if len(digits_only) < 5:
                return False
        return True

    def _dedupe_obligations(self, items: List[Dict[str, str]]) -> List[Dict[str, str]]:
        deduped: List[Dict[str, str]] = []
        seen: set[str] = set()
        for item in items:
            number = (item.get("contractNumber") or "").strip()
            date = (item.get("contractDate") or "").strip()
            obl_type = (item.get("obligationType") or "").strip()
            if not number:
                # Договор БЕЗ номера — законная запись перечня долгов самобанкрота
                # («Задолженность по кредитному договору от 01.04.2025 на сумму …»):
                # номер там не называют вовсе. Раньше такие записи целиком выпадали
                # здесь, и блок «Обязательства» оставался пустым. Пускаем только
                # структурные: с датой и конкретным типом (голый «Договор» — мусор
                # fallback-пути). Ключ дедупа — дата + тип.
                if date in ("", "Не указана") or obl_type in ("", "Договор"):
                    continue
                key = "б/н:{}/{}".format(date, obl_type).lower()
                if key in seen:
                    continue
                seen.add(key)
                deduped.append(item)
                continue
            if not self._is_valid_contract_number(number):
                continue
            # Убираем дубли по номеру договора (дата может дублироваться/шуметь).
            key = number.lower()
            if key in seen:
                continue
            seen.add(key)
            if not date:
                item["contractDate"] = "Не указана"
            deduped.append(item)
        return deduped

