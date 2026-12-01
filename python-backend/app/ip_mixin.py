import logging
import re
from typing import TYPE_CHECKING, Dict, List

from patterns import DEBTOR_BLOCK, value_classes, with_money_class

logger = logging.getLogger(__name__)


class IpExtractionMixin:
    if TYPE_CHECKING:
        # Реализован в document_analyzer.DocumentAnalyzer; здесь только для Pyright
        # (mixin-класс вызывает метод, который появится в итоговом составном классе).
        def clean_extracted_value(self, value: str) -> str: ...

    def extract_ip_enforcement_fields(self, text: str) -> Dict[str, str]:
        """
        Специализированное извлечение данных из искового заявления к индивидуальному предпринимателю.
        """
        fields: Dict[str, str] = {}

        if not text:
            return fields

        normalized_text = text.replace('\u202f', ' ').replace('\xa0', ' ')

        # Основные данные об ответчике (ИП) - используем те же паттерны, что и в extract_fields
        self._set_field(fields, normalized_text, 
            "applicantName",
            [
                r"должник[:\s]*\n\s*ИП\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # должник:\nИП Иванов Иван Иванович
                r"должник[:\s]+ИП\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # должник: ИП Иванов Иван Иванович
                r"ответчик[:\s]*\n\s*ИП\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # ответчик:\nИП Иванов Иван Иванович
                r"ответчик[:\s]+ИП\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # ответчик: ИП Иванов Иван Иванович
                r"должник[:\s]*\n([А-ЯЁ][а-яё\s]{10,50}?)(?:\n|$|[,\[])",
                r"ответчик[:\s]*\n([А-ЯЁ][а-яё\s]{10,50}?)(?:\n|$|[,\[])",
                r"ИП\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # ИП Иванов Иван Иванович (полное ФИО)
                r"индивидуальн[а-яё\s]+предпринимател[ья]\s+([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)",  # индивидуальный предприниматель Иванов Иван Иванович
                r"\[2\]\s*([А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+)"  # [2] Иванов Иван Иванович
            ],
            flags=re.MULTILINE
        )

        # Если нашли имя без "ИП", добавляем префикс
        if "applicantName" in fields and not fields["applicantName"].upper().startswith("ИП"):
            fields["applicantName"] = f"ИП {fields['applicantName']}"

        self._set_field(fields, normalized_text, 
            "birthDate",
            [
                r"\[3\]\s*(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s*г\.р\.\s*\[3\]",
                r"\(дата\s+рождения[:\s]*(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"дата\s+рождения[:\s]+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s*г\.р\.",
                r"родился[^,]*?(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"родилась[^,]*?(\d{1,2}[.,]\d{1,2}[.,]\d{4})"
            ]
        )
        self._set_field(fields, normalized_text, 
            "birthPlace",
            [
                r"\[3\.1\]\s*([А-Яа-яёЁ\-\s]+?)(?=\n|$|,\s*\[|\s*ИНН)",
                r"город\s*/\s*место\s+рождения[:\s]*\[3\.1\]\s*([А-Яа-яёЁ\-\s]+?)(?=\n|$|,)",
                r"(?:место|город)\s+рождения[:\s]*\[3\.1\]\s*([А-Яа-яёЁ\-\s]+?)(?=\n|$|,)",
                r"(?:место|город)\s+рождения[:\s]+([А-Яа-яёЁ\-\s,]+?)(?=\n|ИНН|СНИЛС|адрес|$)",
                r"родился\s+в\s+(?:городе\s+)?([А-Яа-яёЁ\-]+(?:\s+[А-Яа-яёЁ\-]+)*)",
                r"родилась\s+в\s+(?:городе\s+)?([А-Яа-яёЁ\-]+(?:\s+[А-Яа-яёЁ\-]+)*)",
            ]
        )
        # ИНН и ОГРН извлекаем ТОЛЬКО из блока "Должник:" или "Ответчик:" (как в extract_fields)
        debtor_block = None

        # Сначала пытаемся найти блок "Должник:"
        debtor_block_match = re.search(
            DEBTOR_BLOCK,
            normalized_text,
            re.IGNORECASE | re.DOTALL
        )
        if debtor_block_match:
            debtor_block = debtor_block_match.group(1)
            debtor_block = debtor_block.replace('\u202f', ' ').replace('\xa0', ' ')
            logger.debug(f"[extract_ip_enforcement_fields] Найден блок Должник: длина {len(debtor_block)}")

        # Если блока "Должник:" нет, ищем блок "Ответчик:"
        if not debtor_block:
            answer_matches = list(re.finditer(r"Ответчик[:\s]", normalized_text, re.IGNORECASE))
            if answer_matches:
                # Берем первый блок "Ответчик:"
                answer_match = answer_matches[0]
                start_pos = answer_match.start()

                # Находим следующий "Истец:" ПОСЛЕ этого "Ответчик:" или конец документа
                end_pos = len(normalized_text)
                next_plaintiff = re.search(r"Истец[:\s]", normalized_text[start_pos:], re.IGNORECASE)
                if next_plaintiff:
                    end_pos = start_pos + next_plaintiff.start()

                debtor_block = normalized_text[start_pos:end_pos]
                logger.debug(f"[extract_ip_enforcement_fields] Найден блок Ответчик: позиция {start_pos}-{end_pos}, длина {len(debtor_block)}")

            # Извлекаем ИНН и ОГРН только из блока должника/ответчика
        if debtor_block:
            # Извлекаем ИНН
            inn_match = re.search(r"ИНН[:\s]*([0-9\s]{9,12})", debtor_block, re.IGNORECASE)
            if not inn_match:
                inn_match = re.search(r"([0-9\s]{9,12})\s*\[4\]", debtor_block)
            if inn_match:
                inn_value = re.sub(r"\D", "", inn_match.group(1))
                if inn_value and len(inn_value) >= 9 and len(inn_value) <= 12:
                    fields["inn"] = inn_value
                    logger.debug(f"[extract_ip_enforcement_fields] Extracted inn из блока должника/ответчика: {inn_value}")

            # Извлекаем ОГРН/ОГРНИП
            # Сначала ищем маркер [4.1] (ОГРНИП) - это самый специфичный маркер
            ogrn_match = re.search(r"\[4\.1\]\s*([0-9\s]{12,15})", debtor_block)
            if not ogrn_match:
                ogrn_match = re.search(r"([0-9\s]{12,15})\s*\[4\.1\]", debtor_block)
            if not ogrn_match:
                # Ищем явное упоминание ОГРНИП с двоеточием
                ogrn_match = re.search(r"ОГРНИП[:\s]+([0-9\s]{12,15})", debtor_block, re.IGNORECASE)
            if not ogrn_match:
                # Ищем ОГРНИП без двоеточия (пробел или сразу число)
                ogrn_match = re.search(r"ОГРНИП\s+([0-9\s]{12,15})", debtor_block, re.IGNORECASE)
            if not ogrn_match:
                # Ищем число перед ОГРНИП
                ogrn_match = re.search(r"([0-9\s]{12,15})\s+ОГРНИП", debtor_block, re.IGNORECASE)
            if not ogrn_match:
                # Ищем ОГРН (общий паттерн)
                ogrn_match = re.search(r"ОГРН[:\s]*([0-9\s]{12,15})", debtor_block, re.IGNORECASE)
            if not ogrn_match:
                ogrn_match = re.search(r"([0-9\s]{12,15})\s*\[3\]", debtor_block)
            if ogrn_match:
                ogrn_value = re.sub(r"\D", "", ogrn_match.group(1))
                if ogrn_value and len(ogrn_value) >= 12 and len(ogrn_value) <= 15:
                    fields["ogrnip"] = ogrn_value
                    logger.debug(f"[extract_ip_enforcement_fields] Extracted ogrnip из блока должника/ответчика: {ogrn_value}")
        else:
            logger.warning(f"[extract_ip_enforcement_fields] Блоки 'Должник:' и 'Ответчик:' не найдены - ИНН и ОГРН не будут извлечены")
        self._set_field(fields, normalized_text, 
            "snils",
            [
                r"\[5\]\s*([0-9-]{11,14})",
                r"([0-9-]{11,14})\s*\[5\]",
                r"СНИЛС[:\s]*([0-9-]{11,14})",
                r"снилс[:\s]*([0-9-]{11,14})"
            ]
        )
        self._set_field(fields, normalized_text, 
            "applicantAddress",
            [
                r"адрес\s+регистрации[:\s]+([^\n]+)",
                r"место\s+жительства[:\s]+([^\n]+)"
            ]
        )

        # Номер дела
        self._set_field(fields, normalized_text, 
            "caseNumber",
            [
                r"дело[:\s]*№\s*([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # дело №А12-12345/2024
                r"Дело[:\s]*№\s*([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # Дело №А12-12345/2024
                r"номер\s+дела[:\s]*№?\s*([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # номер дела №А12-12345/2024
                r"по\s+делу[:\s]*№\s*([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # по делу №А12-12345/2024
                r"дело[:\s]*№\s*([А-ЯЁ0-9/-]{5,30})",  # дело № с номером минимум 5 символов
                r"Дело[:\s]*№\s*([А-ЯЁ0-9/-]{5,30})",  # Дело № с номером минимум 5 символов
                r"дело[:\s]+([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # дело А12-12345/2024
                r"Дело[:\s]+([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})",  # Дело А12-12345/2024
                r"номер\s+дела[:\s]*([А-ЯЁ0-9/-]{5,30})",  # номер дела с номером минимум 5 символов
                r"№\s*([А-ЯЁ0-9]{1,3}[-/][А-ЯЁ0-9/-]{5,20})(?=\s|$|,|\.|;|:|\n)"  # № с форматом номера дела
            ]
        )

        # Сведения о договоре
        self._set_field(fields, normalized_text, 
            "contractDate",
            [
                r"заключ[её]н[оа]\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s*№"
            ]
        )
        self._set_field(fields, normalized_text, 
            "contractNumber",
            [
                r"договор[ау]?\s*№\s*([A-ZА-ЯЁ0-9/-]+)",
                r"№\s*([0-9]{6,})\s*(?:\(далее|$)"
            ]
        )

        # Финансовые поля ИП (суммы/неустойки/госпошлина)
        self._extract_ip_financials(text, fields, normalized_text)

        # Данные о залоге для ИП
        self._extract_ip_collateral(text, fields, normalized_text)

        return fields

    def _extract_ip_financials(self, text, fields, normalized_text):
        """Финансовые поля ИП: показатели кредита, суммы задолженности, неустойки (построчное суммирование), госпошлина [16]. Вынесено из extract_ip_enforcement_fields."""
        # Финансовые показатели
        self._set_field(fields, normalized_text, 
            "creditAmount",
            [
                r"кредит[а-яё\s]+в\s+сумме\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"в\s+сумме\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?\s+на\s+срок",
                r"сумма\s+кредита[:\s]+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"кредит[а-яё\s]+на\s+сумму\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"кредит[а-яё\s]+в\s+размере\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"размер\s+кредита[:\s]+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"предоставлен\s+кредит\s+в\s+сумме\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"кредит[а-яё\s]+([0-9\s.,]+)\s*(?:руб|рублей|₽)\s+на\s+срок",
                r"договор[а-яё\s]+кредит[а-яё\s]+в\s+сумме\s+([0-9\s.,]+)\s*(?:руб|рублей|₽)?",
                r"\[1000\]\s*([0-9\s.,]+)",
                r"([0-9\s.,]+)\s*\[1000\]"
            ],
            postprocess=self._clean_numeric
        )
        # Опциональный (?:\[[0-9.]+\]\s*)? допускает маркер между числом и
        # единицей измерения ("на срок 36[1001] мес"), не ломая маркерные паттерны.
        self._set_field(fields, normalized_text, 
            "creditTermMonths",
            [
                r"на\s+срок\s+([0-9]+)\s*(?:\[[0-9.]+\]\s*)?(?:месяц(?:ев)?|мес\.?)",
                r"срок\s+кредита[:\s]+([0-9]+)\s*(?:\[[0-9.]+\]\s*)?(?:месяц(?:ев)?|мес\.?)",
                r"срок[:\s]+([0-9]+)\s*(?:\[[0-9.]+\]\s*)?(?:месяц(?:ев)?|мес\.?)",
                r"по\s+истечении\s+([0-9]+)\s*(?:\[[0-9.]+\]\s*)?(?:месяц(?:ев)?|мес\.?)",
                r"\[1001\]\s*([0-9]+)",
                r"([0-9]+)\s*\[1001\]"
            ]
        )
        self._set_field(fields, normalized_text, 
            "creditInterestRate",
            [
                r"под\s+([0-9]+(?:[.,][0-9]+)?)\s*(?:\[[0-9.]+\]\s*)?%",
                r"процентн\w*\s+ставк\w*[^0-9]{0,30}([0-9]+(?:[.,][0-9]+)?)\s*(?:\[[0-9.]+\]\s*)?%",
            ]
        )
        self._set_field(fields, normalized_text, 
            "creditPenaltyRate",
            [
                r"неустойк[ауы]\s+в\s+размере\s+([0-9]+(?:[.,][0-9]+)?)\s*(?:\[[0-9.]+\]\s*)?%",
                r"штраф[а-яё\s]+([0-9]+(?:[.,][0-9]+)?)\s*(?:\[[0-9.]+\]\s*)?%",
                r"неустойк[ауы][^0-9]{0,40}([0-9]+(?:[.,][0-9]+)?)\s*(?:\[[0-9.]+\]\s*)?%"
            ]
        )

        # Суммы задолженности
        self._set_field(fields, normalized_text, 
            "totalDebt",
            [
                r"цена\s+иска[:\s]+([0-9\s.,]+)",
                r"задолженность\s+ответчика\s+составляет\s+([0-9\s.,]+)"
            ],
            postprocess=self._clean_numeric
        )
        self._set_field(fields, normalized_text, 
            "principalDebt13",
            [
                r"ПРОСИТ СУД[\s\S]{1,3000}?-\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*–\s*просроченный\s+основной\s+долг",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[13\]\s*руб[^,\n]*просроченный\s+основной\s+долг",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[13\]\s*руб[^,\n]*основной\s+долг",
                r"просроченный\s+основной\s+долг[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[13\]",
                r"основной\s+долг[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[13\]",
                r"([0-9][0-9\s,]*(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)\s*\[13\]",
                r"\[13\]\s*([0-9][0-9\s,]*(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)",
                r"([0-9][0-9\s,]*(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?\s*(?:[-–—]|—)?\s*просроченный\s+основной\s+долг",
                r"([0-9][0-9\s,]*(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?\s*(?:[-–—]|—)?\s*основной\s+долг",
                r"просроченный\s+основной\s+долг\s*[–—-]\s*([0-9\s\u00a0\u202f,]+(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?",
                r"основной\s+долг\s*[–—-]\s*([0-9\s\u00a0\u202f,]+(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?",
                r"просроченн[а-яё\s]+основн[а-яё\s]+долг\s*[–-]\s*([0-9\s.,]+)"
            ],
            postprocess=self._clean_numeric
        )
        self._set_field(fields, normalized_text, 
            "interest14",
            [
                r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*\[14\]\s*руб\.?\s*[-–]\s*просроченные\s+проценты",
                r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*[-–]\s*просроченные\s+проценты",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[14\]\s*руб[^,\n]*просроченные\s+проценты",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[14\]",
                r"просроченные\s+проценты[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[14\]",
                r"проценты[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[14\]",
                r"\[14\]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)",
                r"([0-9][0-9\s,]*(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?\s*(?:[-–—]|—)?\s*просроченные\s+проценты",
                r"просроченные\s+проценты\s*[–—-]\s*([0-9\s\u00a0\u202f,]+(?:[.,][0-9]+)?)\s*(?:руб(?:\.|лей)?|₽|р\.?)?",
                r"просроченн[а-яё\s]+процент[а-яё\s]*\s*[–-]\s*([0-9\s.,]+)"
            ],
            postprocess=self._clean_numeric
        )
        forfeit15_values: List[float] = []
        claim_block = ""
        claim_start = re.search(r"ПРОСИТ\s+СУД", text, re.IGNORECASE)
        if claim_start:
            start_pos = claim_start.start()
            claim_block = text[start_pos:start_pos + 5000]

        search_forfeit_text = claim_block if claim_block else text

        # \u041a\u043e\u043f\u0435\u0439\u043a\u0438 \u043e\u0431\u044f\u0437\u0430\u0442\u0435\u043b\u044c\u043d\u044b: \u0441\u0443\u043c\u043c\u044b \u0437\u0434\u0435\u0441\u044c \u0441\u043e\u0431\u0438\u0440\u0430\u044e\u0442\u0441\u044f \u0441\u043e \u0432\u0441\u0435\u0439 \u0441\u0442\u0440\u043e\u043a\u0438, \u0438 \u043e\u0431\u0449\u0438\u0439
        # \u0434\u0435\u043d\u0435\u0436\u043d\u044b\u0439 \u043a\u043b\u0430\u0441\u0441 \u0437\u0430\u0431\u0440\u0430\u043b \u0431\u044b \u0438\u0437 \u043d\u0435\u0451 \u0433\u043e\u0434 \u0434\u043e\u0433\u043e\u0432\u043e\u0440\u0430 \u0438 \u043d\u043e\u043c\u0435\u0440 \u043f\u0443\u043d\u043a\u0442\u0430.
        money_pattern = r"\d[\d\u00a0\u202f\s]*[.,]\d{2}"

        # Основной способ: идём по строкам и берём все денежные суммы в строках с "неустойк"
        if search_forfeit_text:
            seen_amounts: set[str] = set()
            for raw_line in search_forfeit_text.splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                if "неустойк" not in line.lower():
                    continue

                # Ищем именно денежные суммы вида "8 226,00", "13 491,78"
                number_matches = re.findall(money_pattern, line)
                if not number_matches:
                    continue

                for num_str in number_matches:
                    num_str = num_str.strip()
                    normalized = (
                        num_str.replace("\u00a0", "")
                        .replace("\u202f", "")
                        .replace(" ", "")
                        .replace(",", ".")
                    )
                    if not normalized or normalized in seen_amounts:
                        continue
                    try:
                        value = float(normalized)
                    except ValueError:
                        continue

                    seen_amounts.add(normalized)
                    forfeit15_values.append(value)
                    logger.debug(
                        f"Найдена неустойка в блоке ПРОСИТ СУД по строке: '{line}' -> {num_str} ({value})"
                    )

        # Fallback: если по строкам ничего не нашли (другой формат документа) — используем старые паттерны
        if not forfeit15_values:
            forfeit15_patterns = [
                r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]\s*руб\.?\s*[-–]\s*неустойк",
                r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*[-–]\s*неустойк",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]\s*руб[^,\n]*неустойка",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]",
                r"неустойка[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]",
                r"\[15\]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)",
                r"неустойка[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"неустойки[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"неустойка[:\s]*([0-9\s,]+)",
                r"неустойки[:\s]*([0-9\s,]+)",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*[-–—]\s*неустойк",
                r"неустойк[^,\n]*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб",
                r"неустойк[ауы]\s*[–-]\s*([0-9\s.,]+)",
            ]
            for pattern in forfeit15_patterns:
                matches = re.finditer(with_money_class(pattern), search_forfeit_text,
                                      re.IGNORECASE | re.MULTILINE)
                for match in matches:
                    if not match.groups():
                        continue
                    forfeit_str = match.group(1).strip()
                    normalized = forfeit_str.replace(" ", "").replace(",", ".")
                    try:
                        forfeit_value = float(normalized)
                        forfeit15_values.append(forfeit_value)
                        logger.debug(f"Найдена неустойка для [15] (fallback): {forfeit_str} ({forfeit_value})")
                    except ValueError:
                        continue

        # Суммируем все найденные неустойки
        if forfeit15_values:
            total_forfeit = sum(forfeit15_values)
            formatted_forfeit = f"{total_forfeit:,.2f}".replace(',', ' ').replace('.', ',')
            fields["forfeit15"] = formatted_forfeit
            fields["forfeit"] = formatted_forfeit
            logger.debug(f"Сумма всех неустоек [15]: {formatted_forfeit} руб. (найдено {len(forfeit15_values)} значений)")
        else:
            # Если не нашли через суммирование, используем старый метод
            self._set_field(fields, normalized_text, 
                "forfeit15",
                [
                    r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]\s*руб\.?\s*[-–]\s*неустойк",
                    r"ПРОСИТ СУД[\s\S]{1,3000}?[-–,]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*руб\.?\s*[-–]\s*неустойк",
                    r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]\s*руб[^,\n]*неустойка",
                    r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]",
                    r"неустойка[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[15\]",
                    r"\[15\]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)",
                    r"неустойка[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                    r"неустойки[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                    r"неустойка[:\s]*([0-9\s,]+)",
                    r"неустойки[:\s]*([0-9\s,]+)",
                    r"([0-9\s,]+)\s*руб[^,\n]*неустойк",
                    r"неустойк[^,\n]*([0-9\s,]+)\s*руб",
                    r"неустойк[ауы]\s*[–-]\s*([0-9\s.,]+)"
                ],
                postprocess=self._clean_numeric
            )
        self._set_field(fields, normalized_text, 
            "stateDuty16",
            [
                r"[-–—]\s*([0-9][0-9\s\u00a0\u202f.,]+)\s*\[16\]",
                r"государственная\s+пошлина[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]",
                r"госпошлина[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]",
                r"пошлина[^,\n]*?([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]\s*руб[^,\n]*государственная\s+пошлина",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]\s*руб[^,\n]*госпошлина",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*\[16\]\s*руб[^,\n]*пошлина",
                r"([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)\s*\[16\]",
                r"\[16\]\s*([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей|₽|р\.?)",
                r"государственной\s+пошлины\s+в\s+размере\s+([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей)",
                r"уплате\s+государственной\s+пошлины\s+в\s+размере\s+([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей)",
                r"госпошлин[ауы]\s+в\s+размере\s+([0-9\s,]+(?:[.,][0-9]+)?)\s*(?:руб|рублей)",
                r"государственная\s+пошлина[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"госпошлина[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"пошлина[:\s]*([0-9\s,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"государственная\s+пошлина[:\s]*([0-9\s,]+)",
                r"госпошлина[:\s]*([0-9\s,]+)",
                r"пошлина[:\s]*([0-9\s,]+)"
            ],
            postprocess=self._clean_numeric
        )

    def _extract_ip_collateral(self, text, fields, normalized_text):
        """Данные о залоге для ИП: номер/дата договора залога, суммы залоговых обязательств, 
           предмет [1221], нормализация суда. Вынесено из extract_ip_enforcement_fields."""
        def filter_contract_number(value):
            """Фильтрует некорректные значения для номера договора"""
            if not value:
                return None
            value = value.strip()
            # Исключаем "от" и другие некорректные значения
            if value.lower() in ["от", "none", "null", ""]:
                return None
            # Убираем "от" в начале или конце
            value = re.sub(r'^\s*от\s+', '', value, flags=re.IGNORECASE)
            value = re.sub(r'\s+от\s*$', '', value, flags=re.IGNORECASE)
            # Убираем "от" с числами в конце (например, "1155555от 01" -> "1155555")
            value = re.sub(r'от\s*\d+\s*$', '', value, flags=re.IGNORECASE)
            # Убираем "от" с датой в конце (например, "1155555от 01.10.2024" -> "1155555")
            value = re.sub(r'от\s*\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*$', '', value, flags=re.IGNORECASE)
            return value.strip() if value.strip() else None

        self._set_field(fields, normalized_text, 
            "ipCollateralContractNumber",
            [
                r"что\s+подтверждается\s+договором\s+залога\s+№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*\[|\s*$|\s*\.)",
                r"что\s+подтверждается\s+договором\s+залога[,\s]+([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)\s+от\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}",
                r"договором\s+залога\s+№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*\[|\s*$|\s*\.)",
                r"договором\s+залога[,\s]+([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)\s+от\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}",
                r"В\s+качестве\s+обеспечения[^.]*?договором\s+залога\s+№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*\[|\s*$|\s*\.)",
                r"В\s+качестве\s+обеспечения[^.]*?договором\s+залога[,\s]+([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)\s+от\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}",
                r"предоставил\s+в\s+залог[^.]*?договором\s+залога\s+№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*\[|\s*$|\s*\.)",
                r"предоставил\s+в\s+залог[^.]*?договором\s+залога[,\s]+([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)\s+от\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}",
                # Паттерны с № - более строгие, исключаем "от"
                r"договор\s+залога[:\s]*№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*$|\s*\.)",
                r"договор\s+залога[^.]*?№\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?=\s+от\s+\d|\s+от\s*$|\s*$|\s*\.)",
                # Паттерны с маркерами
                r"\[0005\]\s*([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)(?!\s*от\s*$)",
                r"([А-ЯЁ0-9/-]+(?:[,\s\-]+[А-ЯЁ0-9/-]+)*?)\s*\[0005\](?!\s*от)"
            ],
            postprocess=filter_contract_number
        )

        # Дата договора залога [0006] - после номера договора залога
        self._set_field(fields, normalized_text, 
            "ipCollateralContractDate",
            [
                r"что\s+подтверждается\s+договором\s+залога[,\s]+[А-ЯЁ0-9/-]+[,\s]+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"договором\s+залога[,\s]+[А-ЯЁ0-9/-]+[,\s]+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"договор\s+залога[:\s]*№?\s*[А-ЯЁ0-9/-]+[,\s]+от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                r"что\s+подтверждается\s+договором\s+залога[^.]*?от\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})"
            ]
        )

        # Сумма требований в реестре [0007] - из фразы "Установить требования... в размере X рублей"
        self._set_field(fields, normalized_text, 
            "ipCollateralClaimAmount",
            [
                r"Установить\s+требования[^.]*?в\s+размере\s+([0-9\s.,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"требования[^.]*?кредиторов[^.]*?ИП[^.]*?в\s+размере\s+([0-9\s.,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"в\s+реестре\s+требований\s+кредиторов[^.]*?ИП[^.]*?в\s+размере\s+([0-9\s.,]+)\s*(?:руб|рублей|₽|р\.?)",
                r"требования[^.]*?Публичного\s+акционерного\s+общества[^.]*?в\s+размере\s+([0-9\s.,]+)\s*(?:руб|рублей|₽|р\.?)"
            ],
            postprocess=self._clean_numeric
        )

        # Специальная обработка для debtSnapshotDate с поддержкой периода "с ДД.ММ.ГГГГ по ДД.ММ.ГГГГ"
        debt_snapshot_date_found = False
        period_patterns = [
            r"расчет\s+задолженности\s+за\s+период\s+с\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+по\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
            r"задолженность\s+за\s+период\s+с\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+по\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
            r"за\s+период\s+с\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+по\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
            r"период\s+с\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+по\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
            r"с\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s+по\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})"
        ]

        for pattern in period_patterns:
            match = re.search(pattern, normalized_text, re.IGNORECASE | re.MULTILINE)
            if match and match.groups() and len(match.groups()) >= 2:
                # Извлекаем обе даты и формируем период в формате "с ДД.ММ.ГГГГ по ДД.ММ.ГГГГ"
                date_start = match.group(1).strip()
                date_end = match.group(2).strip()

                # Нормализуем даты (заменяем запятые на точки)
                date_start = date_start.replace(',', '.')
                date_end = date_end.replace(',', '.')

                # Формируем значение периода
                value = f"с {date_start} по {date_end}"
                fields["debtSnapshotDate"] = value
                logger.debug(f" Extracted debtSnapshotDate from period: {value} (start: {date_start}, end: {date_end})")
                debt_snapshot_date_found = True
                break

        # Если период не найден, используем обычные паттерны
        if not debt_snapshot_date_found:
            logger.debug(" Период не найден, ищем debtSnapshotDate по обычным паттернам...")
            self._set_field(fields, normalized_text, 
                "debtSnapshotDate",
                [
                    r"по\s+состоянию\s+на\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                    r"По\s+состоянию\s+на\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                    r"состоянию\s+задолженности\s+на\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                    r"расчета\s+задолженности\s+на\s+(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                    r"\[1004\]\s*(\d{1,2}[.,]\d{1,2}[.,]\d{4})",
                    r"(\d{1,2}[.,]\d{1,2}[.,]\d{4})\s*\[1004\]"
                ]
            )
        else:
            logger.debug(f" debtSnapshotDate успешно извлечена из периода: {fields.get('debtSnapshotDate')}")

        # Дополнительные сведения
        def clean_court_name(value: str) -> str:
            """Очищает название суда от лишнего текста"""
            if not value:
                return value

            # Убираем лишние слова, которые не относятся к названию суда
            stop_words = [
                "возникает",
                "у конкурсного",
                "по денежным",
                "обязательствам",
                "с даты",
                "вступления",
                "в законную",
                "силу",
                "решения",
                "суда",
                "арбитражного",
                "или",
                "третейского",
                "о взыскании",
                "с должника",
                "денежных",
                "средств"
            ]

            value_lower = value.lower()
            for stop_word in stop_words:
                if stop_word in value_lower:
                    # Обрезаем текст до первого вхождения стоп-слова
                    idx = value_lower.find(stop_word)
                    value = value[:idx].strip()
                    break
            if len(value) < 20 and "арбитражный суд" in value_lower:
                # Ищем более полное название в исходном тексте
                full_patterns = [
                    r"арбитражный\s+суд\s+[А-ЯЁ][^,\n]*?(?:области|края|республики|города|автономного\s+округа|автономной\s+области)",
                    r"арбитражный\s+суд\s+[А-ЯЁ][А-ЯЁа-яё\s]{5,50}?(?:области|края|республики|города)",
                ]
                for pattern in full_patterns:
                    full_match = re.search(pattern, normalized_text, re.IGNORECASE)
                    if full_match:
                        full_name = full_match.group(0)
                        # Проверяем, что это действительно более полное название
                        if len(full_name) > len(value) and "возникает" not in full_name.lower():
                            value = full_name
                            break

            # Ограничиваем длину названия суда (обычно не более 100 символов)
            if len(value) > 100:
                # Пытаемся найти естественную границу (точка, запятая, или конец предложения)
                for delimiter in ['.', ',', '\n']:
                    idx = value.find(delimiter)
                    if 20 < idx < 100:
                        value = value[:idx].strip()
                        break
                else:
                    # Если не нашли естественную границу, просто обрезаем до 100 символов
                    value = value[:100].strip()

            return value.title() if value else value

        self._set_field(fields, normalized_text, 
            "courtName",
            [
                r"(арбитражный\s+суд\s+[А-ЯЁ][А-ЯЁа-яё\s]{3,50}?(?:области|края|республики|города|автономного\s+округа|автономной\s+области))",
                r"(арбитражный\s+суд\s+[А-ЯЁ][А-ЯЁа-яё\s]{3,50}?)(?=\s+[0-9]{5,6}|$|\n|,|\.|у\s+конкурсного|по\s+денежным|возникает)"
            ],
            postprocess=clean_court_name
        )

        creditor_patterns = [
            # Шапка взыскания: "Взыскатель (кредитор): ... Публичное акционерное общество «Сбербанк России» ..."
            r"Взыскатель\s*\(кредитор\)[:\s]*[\r\n]+\s*(?:Публичное\s+акционерное\s+общество[\s\r\n]+)?«?([A-Za-zА-ЯЁа-яё0-9\s\"«»\-]+?)(?:»|\n|ИНН|ОГРН|Место\s+нахождения|Почтовый\s+адрес|Представитель|$)",
            r"Заявитель\s*\(кредитор\)[:\s]*[\r\n]+\s*(?:Публичное\s+акционерное\s+общество[\s\r\n]+)?«?([A-Za-zА-ЯЁа-яё0-9\s\"«»\-]+?)(?:»|\n|ИНН|ОГРН|Место\s+нахождения|Почтовый\s+адрес|Представитель|$)",
            r"истец[:\s]*[\r\n]+\s*([^\n]{3,120}?)(?=\n|ИНН|ОГРН|Место\s+нахождения|Почтовый\s+адрес|$)",
            r"публичного\s+акционерного\s+общества\s+«([^»\n]{2,120})»",
            r"публичного\s+акционерного\s+общества\s+([A-Za-zА-ЯЁа-яё0-9\s\"-]{2,120}?)(?=\s+с\s+ип\b|\s+к\s+ип\b|\s+по\s+кредитному\s+договору\b|,|\n|$)"
        ]
        self._set_field(fields, normalized_text, "creditorName", creditor_patterns)

        # Дублируем суммы в удобные поля, если они не заполнены ранее
        if "totalDebt" in fields and "debtAmount" not in fields:
            fields["debtAmount"] = fields["totalDebt"]
        has_collateral_markers = bool(re.search(r"договор\w*\s+залога|ипотек|предмет\s+залога|\[1221\]", text, re.IGNORECASE))
        if has_collateral_markers and "mortgageCollateralDescription1221" not in fields:
            logger.debug(f" Ищем mortgageCollateralDescription1221 для ИП с залогом...")
            collateral_patterns = [
                r"что\s+подтверждается\s+договором\s+залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([\s\S]+?)(?=Наличие\s+заложенного\s+имущества\s+подтверждается\s+выпиской\s+из\s+ЕГРН|Наличие\s+заложенного|\[1221\]|\.\s+[А-ЯЁ]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)",
                # Без "что", с учетом отсутствия пробела
                r"подтверждается\s+договором\s+залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([\s\S]+?)(?=Наличие\s+заложенного\s+имущества\s+подтверждается\s+выпиской\s+из\s+ЕГРН|Наличие\s+заложенного|\[1221\]|\.\s+[А-ЯЁ]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)",
                # С "В качестве обеспечения"
                r"В\s+качестве\s+обеспечения[^.]*?что\s+подтверждается\s+договором\s+залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([\s\S]+?)(?=Наличие\s+заложенного\s+имущества\s+подтверждается\s+выпиской\s+из\s+ЕГРН|Наличие\s+заложенного|\[1221\]|\.\s+[А-ЯЁ]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)",
                # Более гибкий паттерн: после ":" до конца предложения или до ключевых слов
                r"договором\s+залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([\s\S]+?)(?=Наличие\s+заложенного|\[1221\]|\.\s+[А-ЯЁ]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)",
                # Самый простой паттерн: после ":" до конца абзаца или до ключевых слов
                r"залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([^\n]+(?:\n[^\n]+)*?)(?=Наличие\s+заложенного|\[1221\]|\.\s+[А-ЯЁ]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)",
                # Еще более простой: после ":" до конца строки или до следующего предложения
                r"залога\s+№\s*[А-ЯЁ0-9/-]+(?:\s+от|от)\s+\d{1,2}[.,]\d{1,2}[.,]\d{4}\s*:\s*([^\n\.]+(?:\.[^\n]*)?)(?=Наличие|\[1221\]|\n\s*\n|ПРОСИТ|По\s+состоянию|Сумма\s+к|В\s+результате|$)"
            ]
            self._set_field(fields, normalized_text, "mortgageCollateralDescription1221", collateral_patterns)
            if "mortgageCollateralDescription1221" in fields:
                extracted_value = fields['mortgageCollateralDescription1221']
                logger.debug(f" Извлечено mortgageCollateralDescription1221 ({len(extracted_value)} символов): {extracted_value[:150]}...")
            else:
                logger.warning(f" mortgageCollateralDescription1221 НЕ найдено! Проверяю текст документа...")
                # Попробуем найти фрагмент текста для отладки
                if "подтверждается договором залога" in text.lower():
                    start_idx = text.lower().find("подтверждается договором залога")
                    if start_idx >= 0:
                        snippet = text[max(0, start_idx-50):start_idx+500]
                        logger.debug(f" Найден фрагмент текста: ...{snippet}...")

    def _set_field(self, fields, normalized_text, key: str, patterns, postprocess=None, flags=re.IGNORECASE | re.MULTILINE):
        for pattern in patterns:
            # Денежный класс приводим здесь, а не в каждом списке: списки живут
            # в десятке методов, и старое написание возвращалось с новой правкой.
            match = re.search(value_classes(pattern), normalized_text, flags)
            if match:
                value = match.group(1) if match.groups() else match.group(0)
                value = value.strip()
                value = self.clean_extracted_value(value)
                if postprocess:
                    value = postprocess(value)
                if value:
                    fields[key] = value
                    logger.debug(f"Extracted {key}: {value}")
                    break

    def _clean_numeric(self, value: str) -> str:
        cleaned = value.replace('\u202f', ' ').replace('\xa0', ' ')
        cleaned = re.sub(r'\s*(?:руб\.?|рублей|₽)\.?$', '', cleaned, flags=re.IGNORECASE)
        cleaned = cleaned.strip()
        return cleaned

