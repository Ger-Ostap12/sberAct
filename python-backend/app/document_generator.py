import json
import os
import sys
import time
import uuid
import logging
import re
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Dict, Any, Optional, Set, List
from docx import Document
from docx.document import Document as DocxDocument
from docx.shared import Inches, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.shared import OxmlElement, qn
# Локальный импорт анализатора без package-префикса, чтобы работать при запуске из app/
from claim_resolution import CLAIM_RESOLUTION_TEXTS, CIVIL_DENIAL_TEXT, DENY, PARTIAL, build_partial_denial
from family_blocks import apply_family_blocks
from mortgage_properties import expand_property_blocks
from mortgage_awards import (
    AWARD_BOOKMARKS, DEBT_CLAUSE, DUTY_CLAUSE, TOTAL_CLAUSE,
    DDU_DEBT_CLAUSE, DDU_DUTY_CLAUSE, DDU_TOTAL_CLAUSE, DDU_PENALTY_CLAUSES,
    partial_awards, prepare_partial_awards,
)
from org_normalizer import abbreviate_org_name, has_own_legal_form, is_org_name
from hearing_datetime import format_hearing_datetime
from text_case import normalize_address_case, normalize_name_case
from official_name_case import (
    clerk_case,
    gender_from_full_name,
    gender_of_person,
    inflect_person_name,
    judge_case,
)
from document_analyzer import DocumentAnalyzer
from templates_resolver_mixin import TemplatesResolverMixin
from generator_inflection_mixin import GeneratorInflectionMixin
from docx_ops_mixin import DocxOpsMixin
from obligations_render_mixin import ObligationsRenderMixin
from formatting_mixin import FormattingMixin
import paths

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class DocumentGenerator(TemplatesResolverMixin, GeneratorInflectionMixin, DocxOpsMixin, ObligationsRenderMixin, FormattingMixin):
    def __init__(self):
        """
        Инициализация генератора документов
        """
        self.generated_dir = paths.generated_dir()

        self.documents = {}

        self.templates = self.load_templates()

    def _templates_root(self) -> Path:
        """
        Корень папки с шаблонами. Проверяем несколько возможных путей.
        Приоритет: Shablony, затем Templates/templates для совместимости.
        При запуске из exe: Shablony рядом с exe, затем _internal и встроенные.
        При запуске из исходников — Shablony в корне проекта.
        """
        project_root = self._project_root()
        candidates = []

        if getattr(sys, "frozen", False):
            exe_dir = Path(sys.executable).parent
            # Сначала шаблоны рядом с exe (можно менять без пересборки), затем встроенные в бинарник
            candidates = [
                exe_dir / "Shablony",
                exe_dir / "Templates",
                exe_dir / "templates",
            ]
            meipass = getattr(sys, "_MEIPASS", None)
            if meipass:
                me = Path(meipass)
                candidates.extend([
                    me / "Shablony",
                    me / "Templates",
                    me,
                ])
            candidates.extend([
                exe_dir / "_internal" / "Shablony",
                exe_dir / "_internal" / "Templates",
                exe_dir / "_internal" / "templates",
                project_root / "Shablony",
                project_root / "Templates",
                project_root / "templates",
                exe_dir,
                project_root,
            ])
        else:
            candidates = [
                project_root / "Shablony",  # Основная папка шаблонов
                project_root / "Templates",  # Fallback для совместимости
                project_root,
            ]

        found = self._pick_templates_root(candidates)
        if found is not None:
            return found
        return candidates[0] if candidates else project_root / "Shablony"

    # Признак корня шаблонов: в дереве лежит «Банкротство» (новая раскладка) либо
    # «Ипотека»/«Взыскание». Раньше признаком была старая «шаблоны актов без залогов».
    _ROOT_MARKERS = ("Банкротство", "Ипотека", "Взыскание")
    # Папка-обёртка: у собранного exe кандидатом бывает сам каталог запуска.
    _ROOT_NESTED = ("Shablony", "Templates", "templates")

    @classmethod
    def _looks_like_templates_root(cls, path: Path) -> bool:
        return any((path / marker).is_dir() for marker in cls._ROOT_MARKERS)

    @classmethod
    def _pick_templates_root(cls, candidates: List[Path]) -> Optional[Path]:
        """Первый кандидат, похожий на корень шаблонов, — сам или через обёртку."""
        for p in candidates:
            if cls._looks_like_templates_root(p):
                return p
            for nested in cls._ROOT_NESTED:
                if cls._looks_like_templates_root(p / nested):
                    return p / nested
        return None

    def _project_root(self) -> Path:
        """Корень проекта (родитель python-backend)."""
        return Path(__file__).resolve().parents[2]

    def _resolve_template_path(self, path: Path, allow_any_docx_fallback: bool = True) -> Path:
        """
        Если шаблон не найден — ищем по fallback: корень проекта, альтернативные имена,
        любой .docx в той же папке, папки шаблоны актов без залогов в корне проекта.

        allow_any_docx_fallback=False отключает последний шаг («любой .docx в папке»).
        Этот шаг подставляет ПРОИЗВОЛЬНЫЙ акт, когда нужного файла нет: «О введении
        наблюдения» «О введении конкурсное ликвидируемый», «Продление Б/Д»
        «Реализация ВКЛ несколько договоров». Для актов, ЯВНО выбранных пользователем,
        это недопустимо (решение Андрея): лучше честно сообщить, что шаблона нет, чем
        выдать под видом выбранного акта другой. Для стандартного роутинга шаг оставлен.
        """
        if path.exists():
            return path

        root = self._templates_root()
        proj = self._project_root()

        # 1. Тот же относительный путь в корне проекта (шаблоны актов без залогов/...)
        try:
            rel = path.relative_to(root)
            legacy = proj / rel
            if legacy.exists():
                logger.info(f"Шаблон взят из корня проекта (fallback): {rel}")
                return legacy
        except ValueError:
            pass

        # 2. Прямой поиск в project_root/шаблоны актов без залогов/физ реализация ВКЛ в РТК/
        realization_subdirs = [
            proj / "Shablony" / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            proj / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            proj / "Templates" / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            proj / "templates" / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            root / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            root / "Shablony" / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
            root / "templates" / "шаблоны актов без залогов" / "физ реализация ВКЛ в РТК",
        ]
        target_names = [path.name]
        # Альтернативные имена для типичных шаблонов
        if path.name == "Реализация ВКЛ.docx":
            target_names = ["Реализация ВКЛ.docx", "Реализация ВКЛ несколько договоров.docx", "Реализация принятие РТК.docx"]
        elif path.name == "Реализация принятие РТК.docx":
            target_names = ["Реализация принятие РТК.docx", "Реализация ВКЛ.docx", "Реализация ВКЛ несколько договоров.docx"]

        for search_dir in [path.parent] + realization_subdirs:
            if not search_dir.exists():
                continue
            for name in target_names:
                candidate = search_dir / name
                if candidate.exists():
                    logger.info(f"Используем шаблон (fallback): {candidate}")
                    return candidate
            # Любой .docx в папке — только когда подмена произвольным актом допустима
            if not allow_any_docx_fallback:
                continue
            try:
                for f in sorted(search_dir.glob("*.docx")):
                    logger.info(f"Используем шаблон из папки {search_dir.name}: {f.name}")
                    return f
            except Exception:
                # Без лога сбой обхода каталога неотличим от «шаблонов нет»,
                # а наружу уезжает одинаковое «не найдены шаблоны документов».
                logger.debug(f"Не удалось прочитать каталог шаблонов {search_dir}", exc_info=True)

        return path

    def load_templates(self) -> Dict[str, Dict[str, Any]]:
        """
        Загружает шаблоны документов
        """
        return {
            "rtk_single_obligation": {
                "name": "Решение о включении в РТК (одно обязательство)",
                "type": "single_obligation",
                "fields": [
                    "applicantName", "applicantAddress", "applicationDate",
                    "courtName", "caseNumber", "debtAmount",
                    "creditorName", "debtorName", "contractNumber", "contractDate"
                ]
            },
            "rtk_multiple_obligations": {
                "name": "Решение о включении в РТК (несколько обязательств)",
                "type": "multiple_obligations",
                "fields": [
                    "applicantName", "applicantAddress", "applicationDate",
                    "courtName", "caseNumber", "debtAmount",
                    "creditorName", "debtorName"
                ]
            }
        }

    @staticmethod
    def _extract_org_short_name(candidates: List[Optional[str]]) -> Optional[str]:
        """Достаёт чистое короткое наименование организации из списка кандидатов.

        Приоритет — содержимое ёлочек «...» (канонический формат debtorName:
        «ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ «ОРГТЕХНИКА»» ОРГТЕХНИКА).
        Ёлочки берём раньше остального, потому что legalShortName иногда приходит
        кривым ('ОРГТЕХНИКА" (ООО "ОРГТЕХНИКА")') и извлечение из прямых кавычек
        давало мусор «(ООО». Если ёлочек нет ни у одного кандидата — срезаем
        орг-правовую «шапку» (ООО/общество с ограниченной ответственностью) и
        обрамляющие кавычки у первого непустого кандидата. Возвращает None, если
        ничего осмысленного не нашлось.
        """
        def _clean(s: str) -> str:
            return s.strip(" -\t\n\r«»\"'()")

        # Проход 1: ёлочки «...» — самый надёжный источник.
        for cand in candidates:
            if not cand:
                continue
            m = re.search(r'«\s*([^«»]+?)\s*»', str(cand))
            if m:
                name = _clean(m.group(1))
                if name and '(' not in name and ')' not in name:
                    return name

        # Проход 2: срезаем ОПФ-шапку у первого непустого кандидата.
        for cand in candidates:
            if not cand:
                continue
            s = re.sub(
                r'^(?:ИП\s+)?(?:общество|общества)\s+с\s+ограниченн\w+\s+ответственн\w+\s+',
                '',
                str(cand),
                flags=re.IGNORECASE,
            )
            # Если внутри прямые кавычки "..." — берём первый чистый (без скобок) токен.
            m2 = re.search(r'"\s*([^"()]+?)\s*"', s)
            if m2:
                name = _clean(m2.group(1))
                if name:
                    return name
            name = _clean(s)
            if name and '(' not in name and ')' not in name:
                return name
        return None

    @staticmethod
    def _full_org_name(candidates: List[Optional[str]]) -> Optional[str]:
        """Полное наименование организации для акта: первый кандидат с закавыченным
        именем (канонический формат анализа), иначе первый непустой; длинная форма
        сокращается."""
        cleaned = [re.sub(r"\s+", " ", str(c)).strip() for c in candidates if c and str(c).strip()]
        if not cleaned:
            return None
        quoted = next((c for c in cleaned if "«" in c or "\"" in c), cleaned[0])
        return abbreviate_org_name(quoted)

    def clean_extracted_value(self, value: str) -> str:
        """Очищает извлеченное значение от звездочек и других маскирующих символов"""
        if not value:
            return value

        cleaned = re.sub(r'\*+', '', value)
        cleaned = re.sub(r'\s+', ' ', cleaned)
        cleaned = cleaned.strip()

        return cleaned

    def _prepare_replacement_data(self, doc: DocxDocument, data: Dict[str, Any]) -> Dict[str, Any]:
        """Подготовка cleaned_data для подстановки: очистка от звёздочек,
        нормализация ЮЛ/КФХ/ИП, адреса, дат, синхронизация и форматирование сумм,
        поля промежуточных актов и третьих лиц. Возвращает cleaned_data.
        Вынесено из replace_document_data без изменения поведения (gen-golden).
        """
        logger.info("Заменяем данные в документе")
        logger.info(f"Данные для замены: {data}")

        cleaned_data = {}
        for key, value in data.items():
            if isinstance(value, str):
                cleaned_data[key] = self.clean_extracted_value(value)
            elif isinstance(value, list):
                cleaned_list = []
                for item in value:
                    if isinstance(item, dict):
                        cleaned_item = {}
                        for item_key, item_value in item.items():
                            if isinstance(item_value, str):
                                cleaned_item[item_key] = self.clean_extracted_value(item_value)
                            else:
                                cleaned_item[item_key] = item_value
                        cleaned_list.append(cleaned_item)
                    elif isinstance(item, str):
                        cleaned_list.append(self.clean_extracted_value(item))
                    else:
                        cleaned_list.append(item)
                cleaned_data[key] = cleaned_list
            else:
                cleaned_data[key] = value

        logger.info(f"Очищенные данные: {cleaned_data}")
        logger.info(f" Ключевые поля в cleaned_data: creditorName={cleaned_data.get('creditorName')}, inn={cleaned_data.get('inn')}, creditorAddress={cleaned_data.get('creditorAddress')}")

        # ЮЛ-должник в [2]/[2.x] — полное наименование с правовой формой, длинная
        # форма сокращается («ООО «Ромашка»»): сокращение не склоняется, поэтому
        # одно значение годится во все падежи.
        if (cleaned_data.get("entityType") or "").strip().lower() == "legal":
            legal_name = self._full_org_name([
                cleaned_data.get("debtorName"),
                cleaned_data.get("applicantName"),
                cleaned_data.get("legalShortName"),
            ])
            if legal_name:
                cleaned_data["applicantName"] = legal_name
                cleaned_data["applicantNameGenitive"] = legal_name
                cleaned_data["applicantNameDative"] = legal_name
                cleaned_data["applicantNameInstrumental"] = legal_name
                cleaned_data["applicantNameAccusative"] = legal_name
                cleaned_data["legalShortName"] = legal_name
                logger.info(f" Для ЮЛ нормализовано имя должника: {legal_name}")


        creditor_name = str(cleaned_data.get("creditorName") or "").strip()
        if creditor_name:
            if creditor_name.upper().startswith("ФНС"):
                # ФНС: в шаблонах маркер [989] стоит ПОСЛЕ "ФНС России в лице", поэтому
                # кладём в [989] только часть после "в лице" (иначе "ФНС России в лице
                # ФНС России в лице …" — дублирование). Регистр НЕ нормализуем — там
                # аббревиатуры ИФНС/УФНС, которые title-case ломает (ИФНС Ифнс).
                cleaned_data["_fnsCreditor"] = True
                m = re.match(r'^\s*ФНС\s+России\s+в\s+лице\s+(.+)$', creditor_name,
                             re.IGNORECASE | re.DOTALL)
                if m:
                    inspection = re.sub(r'\s+', ' ', m.group(1)).strip(' ,.')
                    cleaned_data["creditorName"] = inspection
                    logger.info(f"ФНС: в [989] подставим инспекцию: {inspection}")
            else:
                normalized_creditor_name = abbreviate_org_name(creditor_name)
                if normalized_creditor_name and normalized_creditor_name != creditor_name:
                    cleaned_data["creditorName"] = normalized_creditor_name
                    logger.info(f"Название кредитора сокращено: {normalized_creditor_name}")

        # Адрес должника/заявителя не должен совпадать с адресом кредитора (частая ошибка извлечения)
        applicant_addr = (cleaned_data.get("applicantAddress") or "").strip()
        creditor_addr = (cleaned_data.get("creditorAddress") or "").strip()
        if applicant_addr and creditor_addr and applicant_addr == creditor_addr:
            cleaned_data["applicantAddress"] = ""
            logger.warning("Адрес заявителя совпадал с адресом кредитора — очищен (маркер [6] останется пустым)")

        # [11] — только дата публикации на сайте ЕФРСБ (не подставляем дату Коммерсанта)
        # Для газеты «Коммерсантъ» используются [67] (номер) и [68] (дата)
        if not cleaned_data.get("efirsbPublicationDate"):
            # Fallback только из полей, связанных с ЕФРСБ/сообщением, не из messageDate (может быть Коммерсант)
            for field in ("publicationDate",):
                value = cleaned_data.get(field)
                if value:
                    cleaned_data["efirsbPublicationDate"] = value
                    logger.info("Используем %s как efirsbPublicationDate для плейсхолдера [11]", field)
                    break

        entity_type = (cleaned_data.get("entityType") or "").lower()
        source_doc_type = (cleaned_data.get("sourceDocumentType") or "").lower()
        is_ip = "ip_enforcement" in source_doc_type
        is_kfh = bool(cleaned_data.get("isKfh"))

        # Очистка имени для КФХ: убираем "ГЛАВА КФХ ИП" и оставляем только ФИО
        if is_kfh:
            kfh_head_name = cleaned_data.get("kfhHeadName", "")
            if kfh_head_name:
                cleaned_data["applicantName"] = kfh_head_name
                logger.info(f"Используем kfhHeadName для КФХ: '{kfh_head_name}'")
            else:
                applicant_name = cleaned_data.get("applicantName", "")
                if applicant_name:
                    cleaned_name = re.sub(
                        r'^(ГЛАВА\s+КФХ\s+ИП\s+|ГЛАВА\s+КФХ\s+|КФХ\s+ИП\s+|ИП\s+ГЛАВА\s+КФХ\s+)',
                        '',
                        applicant_name,
                        flags=re.IGNORECASE
                    ).strip()
                    if cleaned_name:
                        cleaned_data["applicantName"] = cleaned_name
                        logger.info(f"Очищено имя КФХ: '{applicant_name}' -> '{cleaned_name}'")

                debtor_name = cleaned_data.get("debtorName", "")
                if debtor_name:
                    cleaned_debtor_name = re.sub(
                        r'^(ГЛАВА\s+КФХ\s+ИП\s+|ГЛАВА\s+КФХ\s+|КФХ\s+ИП\s+|ИП\s+ГЛАВА\s+КФХ\s+)',
                        '',
                        debtor_name,
                        flags=re.IGNORECASE
                    ).strip()
                    if cleaned_debtor_name:
                        cleaned_data["debtorName"] = cleaned_debtor_name
                        logger.info(f"Очищено debtorName КФХ: '{debtor_name}' -> '{cleaned_debtor_name}'")

            kfh_head_name = cleaned_data.get("kfhHeadName", "")
            if kfh_head_name:
                analyzer = DocumentAnalyzer()

                genitive = analyzer._convert_name_to_genitive(kfh_head_name)
                if genitive:
                    cleaned_data["applicantNameGenitive"] = genitive
                    logger.info(f"КФХ: пересоздан applicantNameGenitive из kfhHeadName: '{genitive}'")

                instrumental = analyzer._convert_name_to_instrumental(kfh_head_name)
                if instrumental:
                    cleaned_data["applicantNameInstrumental"] = instrumental
                    logger.info(f"КФХ: пересоздан applicantNameInstrumental из kfhHeadName: '{instrumental}'")

                accusative = analyzer._convert_name_to_accusative(kfh_head_name)
                if accusative:
                    cleaned_data["applicantNameAccusative"] = accusative
                    logger.info(f"КФХ: пересоздан applicantNameAccusative из kfhHeadName: '{accusative}'")
            else:
                # Если kfhHeadName нет, просто очищаем префиксы
                for field_name in ["applicantNameGenitive", "applicantNameInstrumental", "applicantNameAccusative"]:
                    field_value = cleaned_data.get(field_name, "")
                    if field_value:
                        cleaned_field_value = re.sub(
                            r'^(ГЛАВА\s+КФХ\s+ИП\s+|ГЛАВА\s+КФХ\s+|КФХ\s+ИП\s+|ИП\s+ГЛАВА\s+КФХ\s+)',
                            '',
                            field_value,
                            flags=re.IGNORECASE
                        ).strip()
                        if cleaned_field_value:
                            cleaned_data[field_name] = cleaned_field_value
                            logger.info(f" Очищено {field_name} КФХ: '{field_value}' -> '{cleaned_field_value}'")

        if entity_type == "legal" and not is_ip:
            ogrn_value = re.sub(r"\D", "", str(cleaned_data.get("ogrn") or ""))
            inn_value = re.sub(r"\D", "", str(cleaned_data.get("companyInn") or cleaned_data.get("inn") or ""))

            if ogrn_value:
                cleaned_data["ogrn"] = ogrn_value
                cleaned_data["birthDate"] = ogrn_value

            if inn_value:
                cleaned_data["inn"] = inn_value
                cleaned_data["companyInn"] = inn_value

            cleaned_data.pop("snils", None)

        # Для ИП сохраняем все поля, включая birthDate, snils, ipCollateralContractNumber
        if is_ip:
            logger.info(f" Проверка полей для ИП: birthDate={cleaned_data.get('birthDate')}, snils={cleaned_data.get('snils')}, ipCollateralContractNumber={cleaned_data.get('ipCollateralContractNumber')}")

        # Проверяем наличие новых полей
        new_fields = ['principalDebt13', 'interest14', 'forfeit15', 'stateDuty16']
        for field in new_fields:
            if field in cleaned_data:
                logger.info(f"Найдено поле {field}: {cleaned_data[field]}")
            else:
                logger.info(f"Поле {field} НЕ НАЙДЕНО в cleaned_data")

        # Проверяем наличие полей для ИП
        ip_fields = ['birthDate', 'snils', 'ipCollateralContractNumber', 'ipCollateralContractDate', 'ipCollateralClaimAmount']
        for field in ip_fields:
            if field in cleaned_data:
                logger.info(f"Найдено поле ИП {field}: {cleaned_data[field]}")
            else:
                logger.info(f"Поле ИП {field} НЕ НАЙДЕНО в cleaned_data")

        # Очистка адреса от маркера [6] для процедуры "умерший"
        procedure_type = (cleaned_data.get('procedureType') or '').lower()
        procedure_type_raw = (cleaned_data.get('procedureTypeRaw') or '').lower()
        if procedure_type == "deceased" or any(keyword in procedure_type_raw for keyword in ["умер", "умерший", "смерть", "смерти"]):
            applicant_address = cleaned_data.get("applicantAddress", "")
            if applicant_address:
                cleaned_address = re.sub(r'\s*\[6\]\s*', ' ', applicant_address, flags=re.IGNORECASE).strip()
                if cleaned_address != applicant_address:
                    cleaned_data["applicantAddress"] = cleaned_address
                    logger.info(f"Очищен адрес для умершего: '{applicant_address}' -> '{cleaned_address}'")

        current_date = datetime.now().strftime("%d.%m.%Y")
        cleaned_data["currentDate"] = current_date
        logger.info(f"Текущая дата формирования акта: {current_date}")

        # Обработка пользовательской даты: YYYY-MM-DD (из input type="date") -> DD.MM.YYYY
        date_value = cleaned_data.get("date")
        if date_value:
            if re.match(r'^\d{4}-\d{2}-\d{2}$', date_value):
                try:
                    date_obj = datetime.strptime(date_value, "%Y-%m-%d")
                    cleaned_data["date"] = date_obj.strftime("%d.%m.%Y")
                    logger.info(f"Конвертирована дата: {date_value} -> {cleaned_data['date']}")
                except ValueError:
                    logger.warning(f"Не удалось распарсить дату: {date_value}")

        # Маркер [13] «Основной долг» питают ТРИ поля (principalDebt13,
        # principalDebt, loanDebt), а подстановка идёт циклом по cleaned_data —
        # значит маркер занимало то поле, которое раньше попало в СЛОВАРЬ, то
        # есть порядок вставки ключей, а не смысл. Замер по корпусу: [13] брал
        # principalDebt у 66 документов, loanDebt у 10, principalDebt13 у 3.
        # Отсюда два вида расхождений с формой:
        #   корпус-11/-12  в графу основного долга уезжала ОБЩАЯ сумма
        #                  1 871 897 982,82 (эталон записал её как «Общая
        #                  сумма долга»), потому что loanDebt оказался первым;
        #   корпус-45      самобанкрот: principalDebt13 держал 158 434,00 —
        #                  сумму ОДНОГО кредитора при итоге 2 126 507,25, —
        #                  и печатал её при ПУСТОМ поле формы.
        #
        # Правило (решение Андрея 09.10.2026): в [13] печатается РОВНО то, что
        # юрист видит в поле «Основной долг». Форма показывает
        # `principalDebt || loanDebt` (FinancesSection.tsx), поэтому сводим все
        # три поля к одному значению — и порядок словаря перестаёт решать.
        # Пустое значение гасит маркер: у самобанкрота единого основного долга
        # нет, у него список кредиторов.
        #
        # Ссудная ГП [17] (loanStateDuty17) здесь НЕ ЗАТРАГИВАЕТСЯ: это другое
        # поле со своим маркером и своей логикой удаления строки.
        осн_долг = str(cleaned_data.get("principalDebt")
                       or cleaned_data.get("loanDebt") or "").strip()
        for поле in ("principalDebt", "principalDebt13", "loanDebt"):
            cleaned_data[поле] = осн_долг

        if cleaned_data.get("interest") and not cleaned_data.get("interest14"):
            cleaned_data["interest14"] = cleaned_data["interest"]
        elif cleaned_data.get("interest14") and not cleaned_data.get("interest"):
            cleaned_data["interest"] = cleaned_data["interest14"]

        if cleaned_data.get("forfeit") and not cleaned_data.get("forfeit15"):
            cleaned_data["forfeit15"] = cleaned_data["forfeit"]
        elif cleaned_data.get("forfeit15") and not cleaned_data.get("forfeit"):
            cleaned_data["forfeit"] = cleaned_data["forfeit15"]

        # Штрафы — та же строка акта, что неустойка ([15]). Нулевая неустойка
        # значением считаться не должна, иначе штрафы из заявления («194,86 руб.
        # – штрафы») в акт не попадают, хотя входят в общую сумму требования.
        if (not self._is_zero_amount(cleaned_data.get("penalties"))
                and self._is_zero_amount(cleaned_data.get("forfeit15"))):
            cleaned_data["forfeit15"] = cleaned_data["penalties"]
            cleaned_data["forfeit"] = cleaned_data["penalties"]
            # Сумма пришла из штрафов — и в акте она называется штрафами.
            cleaned_data["_penaltyIsFine"] = True

        if cleaned_data.get("stateDuty") and not cleaned_data.get("stateDuty16"):
            cleaned_data["stateDuty16"] = cleaned_data["stateDuty"]
        elif cleaned_data.get("stateDuty16") and not cleaned_data.get("stateDuty"):
            cleaned_data["stateDuty"] = cleaned_data["stateDuty16"]

       
        # [16] и [17] — независимые госпошлины: отсутствующая сумма
        # не заполняется значением другой пошлины.

        # Форматирование сумм: приводим все суммы к виду '1 234 567,89'
        amount_fields = ["loanDebt", "principalDebt", "principalDebt13", "interest", "interest14",
                        "forfeit", "forfeit15", "penalties", "stateDuty", "stateDuty16", "loanStateDuty17",
                        "totalDebt", "debtAmount", "bankCommission", "priorAmount", "priorStateDuty",
                        # ФНС-суммы по очередям реестра (недоимка/штрафы/пени/осн.долг/подытоги)
                        "fnsQ1Arrears", "fnsQ2Arrears", "fnsQ3Arrears",
                        "fnsQ3Penalties", "fnsQ3Forfeit", "fnsQ3LoanDebt",
                        "fnsQ1Total", "fnsQ2Total", "fnsQ3Total"]
        if self._is_ddu_mortgage_decision(cleaned_data) or self._is_full_mortgage_decision(cleaned_data):
            amount_fields.append("forfeitInterest1362")
        for field in amount_fields:
            if field in cleaned_data and cleaned_data[field]:
                raw = str(cleaned_data[field]).strip()

                tmp = raw.replace("\u202f", " ").replace("\xa0", " ").replace(" ", "")
                has_comma = "," in tmp
                has_dot = "." in tmp

                if has_comma and has_dot:
                    # Если есть и запятая, и точка, считаем, что запятая — разделитель копеек
                    if tmp.rfind(",") > tmp.rfind("."):
                        tmp = tmp.replace(".", "")
                        tmp = tmp.replace(",", ".")
                    else:
                        tmp = tmp.replace(",", "")
                else:
                    tmp = tmp.replace(",", ".")

                tmp = re.sub(r"[^0-9.]", "", tmp)
                parts = tmp.split(".")
                if len(parts) > 2:
                    tmp = parts[0] + "." + "".join(parts[1:])

                try:
                    number = float(tmp) if tmp else None
                except Exception:
                    number = None

                if number is not None:
                    formatted = self._format_amount_value(number)
                    cleaned_data[field] = formatted
                    logger.info(f"Форматирована сумма {field}: {formatted}")

        self._fill_fns_arrears(cleaned_data)

        placeholders_in_doc = self._collect_placeholders(doc)

        # Дополнительная подготовка данных для заявлений к ИП
        source_document_type = (data.get("sourceDocumentType") or "").lower()
        if source_document_type:
            cleaned_data.setdefault("sourceDocumentType", source_document_type)
        if source_document_type in ["ip_enforcement_statement", "ip_enforcement_statement_collateral",
                                    "ip_enforcement_realization", "ip_enforcement_realization_collateral",
                                    "ip_enforcement_restructuring", "ip_enforcement_restructuring_collateral",
                                    "ip_collection", "ip_collection_collateral", "ip_collection_collateral_auto"]:
            applicant_name = cleaned_data.get("applicantName")
            if applicant_name and not applicant_name.upper().startswith("ИП"):
                cleaned_data["applicantNameRaw"] = applicant_name
                cleaned_data["applicantName"] = f"ИП {applicant_name}"

            if "totalDebt" not in cleaned_data and cleaned_data.get("debtAmount"):
                cleaned_data["totalDebt"] = cleaned_data["debtAmount"]

            if "debtAmount" not in cleaned_data and cleaned_data.get("totalDebt"):
                cleaned_data["debtAmount"] = cleaned_data["totalDebt"]

            # Для ip_collection, ip_collection_collateral и ip_collection_collateral_auto проверяем наличие полей [1000], [1001], [1004]
            if source_document_type in ("ip_collection", "ip_collection_collateral", "ip_collection_collateral_auto"):
                logger.info(f"Проверка полей для ip_collection:")
                logger.info(f"  creditAmount [1000]: {cleaned_data.get('creditAmount')}")
                logger.info(f"  creditTermMonths [1001]: {cleaned_data.get('creditTermMonths')}")
                logger.info(f"  debtSnapshotDate [1004]: {cleaned_data.get('debtSnapshotDate')}")
                if not cleaned_data.get('creditAmount'):
                    logger.warning(f"Поле creditAmount [1000] не найдено для ip_collection")
                if not cleaned_data.get('creditTermMonths'):
                    logger.warning(f"Поле creditTermMonths [1001] не найдено для ip_collection")
                if not cleaned_data.get('debtSnapshotDate'):
                    logger.warning(f"Поле debtSnapshotDate [1004] не найдено для ip_collection")

        # Для шаблонов с несколькими обязательствами используем данные первого договора в базовых плейсхолдерах
        # НО для ипотеки не делаем этого, так как там обязательства обрабатываются отдельно
        is_mortgage_doc = (cleaned_data.get("sourceDocumentType") or "").lower() == "mortgage_claim"
        if not is_mortgage_doc:
            has_contract_date_placeholder = "[100]" in placeholders_in_doc
            has_contract_number_placeholder = "[110]" in placeholders_in_doc

            obligations_list = cleaned_data.get("obligations")
            if obligations_list and isinstance(obligations_list, list):
                primary_obligation = next((item for item in obligations_list if isinstance(item, dict)), None)
                if primary_obligation:
                    primary_date = primary_obligation.get("contractDate")
                    primary_number = primary_obligation.get("contractNumber")

                    if primary_date and has_contract_date_placeholder:
                        original_dates = cleaned_data.get("contractDate")
                        if original_dates and original_dates != primary_date:
                            cleaned_data.setdefault("contractDateList", original_dates)
                        cleaned_data["contractDate"] = primary_date

                    if primary_number and has_contract_number_placeholder:
                        original_numbers = cleaned_data.get("contractNumber")
                        if original_numbers and original_numbers != primary_number:
                            cleaned_data.setdefault("contractNumberList", original_numbers)
                        cleaned_data["contractNumber"] = primary_number

        # Заполняем поля [86] (причина) и [87] (для сторон) для актов "Отложение" и "Возврат"
        reason = (
            cleaned_data.get('intermediate_postponement_reason') or
            cleaned_data.get('intermediate_postponement_third_party_reason') or
            cleaned_data.get('intermediate_return_reason') or
            cleaned_data.get('acceptance_no_motion_other_reason') or
            ''
        )
        for_parties = (
            cleaned_data.get('intermediate_postponement_forParties') or
            cleaned_data.get('intermediate_postponement_third_party_forParties') or
            cleaned_data.get('intermediate_return_forParties') or
            cleaned_data.get('acceptance_no_motion_other_forParties') or
            ''
        )

        if reason:
            cleaned_data['reason86'] = reason
            logger.info(f"Установлено поле reason86 (маркер [86]): {reason[:100]}...")
        if for_parties:
            cleaned_data['forParties87'] = for_parties
            logger.info(f"Установлено поле forParties87 (маркер [87]): {for_parties[:100]}...")

        # Заполняем поле [85] (запросы суда) для актов "Отложение", "Определение о принятии", "Принятие после Б/Д"
        court_requests = (
            cleaned_data.get('intermediate_postponement_courtRequests') or
            cleaned_data.get('intermediate_postponement_third_party_courtRequests') or
            cleaned_data.get('acceptance_definition_courtRequests') or
            cleaned_data.get('acceptance_after_no_motion_courtRequests') or
            ''
        )
        if court_requests:
            cleaned_data['courtRequests85'] = court_requests
            logger.info(f"Установлено поле courtRequests85 (маркер [85]): {court_requests[:100]}...")

        
        interested = self._collect_interested_persons(cleaned_data)
        if interested:
            cleaned_data['thirdPartyName25'] = interested[0]['name']
            logger.info(f"Установлено поле thirdPartyName25 (маркер [25]): {interested[0]['name'][:100]}")

            for idx, person in enumerate(interested[:self.MAX_INTERESTED_SLOTS], start=1):
                cleaned_data[f'interestedName25_{idx}'] = person['name']
                cleaned_data[f'interestedBirthDate52_{idx}'] = person['birthDate']
                cleaned_data[f'interestedAddress54_{idx}'] = person['address']
            logger.info(f"Заинтересованных лиц в пуле: {len(interested)}")

        # [19.1] — тот же срок, что [19], но прописью: в шапке резолютивки
        # печатают «19 мая 2025 года», а не «19.05.25».
        # Источник даты в шапке финального акта — поле срока, а если юрист
        # заполнил только общую дату акта, берём её: раньше там стоял [66].
        _deadline = (str(cleaned_data.get("considerationDeadline19") or "").strip()
                     or str(cleaned_data.get("date") or "").strip())
        if _deadline:
            cleaned_data["considerationDeadline19Words"] = self._date_in_words(_deadline)
        return cleaned_data

    # Слотов под заинтересованных лиц в легенде маркеров: [25.1]-[25.5]
    MAX_INTERESTED_SLOTS = 5

    @staticmethod
    def _collect_interested_persons(cleaned_data: Dict[str, Any]) -> List[Dict[str, str]]:
        """Единый пул заинтересованных лиц: наследники, затем третьи лица.

        Заинтересованное лицо = наследник = третье лицо (решение от 16.07) — в маркеры
        подставляется любой из них, они равны. Порядок: сначала heirs, следом thirdParties.
        Место рождения ([53.x]) в пул не входит: такого поля нет ни у наследника, ни у
        третьего лица — маркер вычищается из текста (_cleanup_empty_person_components).
        """
        persons: List[Dict[str, str]] = []

        def _add(raw: Any) -> None:
            if not isinstance(raw, dict):
                return
            name = str(raw.get('name') or '').strip()
            if not name:
                return
            persons.append({
                'name': name,
                'birthDate': str(raw.get('birthDate') or '').strip(),
                'address': str(raw.get('address') or '').strip(),
            })

        for source_key in ('heirs', 'thirdParties'):
            source = cleaned_data.get(source_key)
            if isinstance(source, list):
                for raw_person in source:
                    _add(raw_person)

        # Легаси-путь: плоские поля thirdParty* (когда массивов нет вообще)
        if not persons and cleaned_data.get('thirdPartyName'):
            _add({
                'name': cleaned_data.get('thirdPartyName'),
                'birthDate': cleaned_data.get('thirdPartyBirthDate'),
                'address': cleaned_data.get('thirdPartyAddress'),
            })

        return persons

    def _apply_debtor_name_field_mapping(self, cleaned_data: Dict[str, Any], field_mapping: Dict[str, str], is_mortgage_document: bool) -> Dict[str, str]:
        """Настраивает маппинг [2]/[2.1]/[2.2] под должника: для не-ипотеки —
        дательный падеж (applicantNameDative); для ипотеки — ОПФ/падежи
        mortgageDebtorName|debtorName и правки field_mapping. Возвращает
        (возможно пересозданный) field_mapping. Вынесено из replace_document_data
        без изменения поведения (gen-golden).
        """
        # Для всех типов, кроме ипотеки, [2.2] - это имя должника в дательном падеже (applicantNameDative)
        # Для ипотеки [2.2] - это представитель истца (mortgageRepresentative22)
        if not is_mortgage_document:
            if cleaned_data.get("applicantNameDative"):
                field_mapping["applicantNameDative"] = "2.2"
                field_mapping.pop("mortgageRepresentative22", None)
                logger.info(f"Используем applicantNameDative для [2.2]: {cleaned_data.get('applicantNameDative')}")

        if is_mortgage_document:
            field_mapping = dict(field_mapping)
            # НОВАЯ схема финансов ипотеки (ипотека_маркера.md, разд. 2 «Финансовые данные»):
            #   [12]=общая сумма долга, [13]=осн.долг, [14]=проценты, [15]=неустойка,
            #   [16]=госпошлина, [1360]=итог, [1361]=досуд.экспертиза, [1362]=неустойка за проценты.
            # База уже даёт totalDebt→12, principalDebt→13, interest→14, forfeit→15,
            # stateDuty→16 — их НЕ трогаем. Снимаем только старую ипотечную схему
            # ([10]/[11]/[12]-проценты) и переносим досуд.экспертизу [16]→[1361].
            # Старая ипотечная схема ([10]/[11]/[12]-проценты, [111]-[114]) удалена из
            # базового маппинга целиком — ни один ипотечный шаблон её не использует.
            # Детали кредита теперь [1000]-[1003], номера договоров — [110]-[115].
            field_mapping["mortgageCreditAmount111"] = "1000"
            field_mapping["mortgageCreditTerm112"] = "1001"
            field_mapping["mortgageInterestRate113"] = "1002"
            field_mapping["mortgagePenaltyRate114"] = "1003"
            field_mapping["pretrialExpenses16"] = "1361"
            field_mapping["pretrialExpenses"] = "1361"
            field_mapping["totalWithDuty1360"] = "1360"           # [1360] - итоговая сумма
            # Представитель истца (ипотека_маркера.md, разд. «Представители»):
            #   [1440]=ФИО, [1441]=доверенность с, [1442]=доверенность по.
            # Фронт кладёт ФИО в representativeName (mortgageRepresentative22 копируется
            # в него на форме), даты — representativePoaFrom/To (уже ДД.ММ.ГГГГ).
            # Каноним — representativeName; старый ключ убираем, чтобы пустой не затирал [1440].
            if not cleaned_data.get("representativeName") and cleaned_data.get("mortgageRepresentative22"):
                cleaned_data["representativeName"] = cleaned_data["mortgageRepresentative22"]
            field_mapping.pop("mortgageRepresentative22", None)
            field_mapping["representativeName"] = "1440"
            field_mapping["representativePoaFrom"] = "1441"
            field_mapping["representativePoaTo"] = "1442"
            # [1302] — вышестоящая инстанция (извещение: «поручением [1302]»,
            # «в здании [1302]», «направлено в [1302]», подпись). Основные вхождения —
            # родительный («поручением [суда]», «в здании [суда]»), поэтому склоняем
            # higherCourt в родительный (решение Андрея 31.07.2026). В шаблоне убрано
            # лишнее слово «суда» после [1302] — склонённая форма уже включает «суда».
            higher_court = (cleaned_data.get("higherCourt") or "").strip()
            if higher_court:
                cleaned_data["higherCourtGenitive1302"] = self._court_name_to_case(higher_court, "gent", agree_gender="masc")
                field_mapping["higherCourtGenitive1302"] = "1302"
                # [1302.1] — та же инстанция в ИМЕНИТЕЛЬНОМ: «дело будет направлено
                # в Ростовский областной суд». Родительный [1302] там давал
                # «направлено в Ростовского областного суда».
                cleaned_data["higherCourtNominative1302_1"] = higher_court
                field_mapping["higherCourtNominative1302_1"] = "1302.1"
            else:
                field_mapping["higherCourt"] = "1302"  # пусто → мягкая чистка сотрёт маркер
                field_mapping["higherCourtNominative1302_1"] = "1302.1"
            # [1308] адрес здания вышестоящей инстанции, [1309] адрес для почтовой
            # корреспонденции вышестоящей инстанции — новые поля формы (извещение).
            field_mapping["higherCourtAddress"] = "1308"
            field_mapping["higherCourtPostalAddress"] = "1309"
            # Добавляем mortgageDebtorName в маппинг для [2]
            field_mapping["mortgageDebtorName"] = "2"
            # [100]/[110] обычно заполняет replace_obligations_data из массива
            # obligations. Но в ипотечной форме договор один и приходит плоскими
            # contractNumber/contractDate — без массива маркеры оставались пустыми,
            # и зачистка уносила вместе с ними всю фразу «задолженность по
            # кредитному договору № … от … за период … в размере …».
            _obligations = cleaned_data.get("obligations")
            if isinstance(_obligations, list) and _obligations:
                field_mapping.pop("contractDate", None)
                field_mapping.pop("contractNumber", None)
            else:
                field_mapping["contractDate"] = "100"
                field_mapping["contractNumber"] = "110"
                logger.info("Ипотека без массива обязательств — [100]/[110] из contractDate/contractNumber")

            # [1360] «а всего взыскать» = общая сумма долга + госпошлина.
            if not cleaned_data.get("totalWithDuty1360"):
                def _amount_to_num(raw: str) -> float:
                    s = re.sub(r"[^\d.,]", "", re.sub(r"\s", "", str(raw or "")))
                    if not s:
                        return 0.0
                    if "," in s:  # запятая — десятичный разделитель, точки — разряды
                        s = s.replace(".", "").replace(",", ".")
                    try:
                        return float(s)
                    except ValueError:
                        return 0.0
                _total = _amount_to_num(cleaned_data.get("totalDebt"))
                _duty = _amount_to_num(cleaned_data.get("stateDuty16") or cleaned_data.get("stateDuty"))
                if _total:
                    cleaned_data["totalWithDuty1360"] = self._format_amount_value(_total + _duty)

            # Родительный падеж названия суда для акта ([002.1]). Приоритет —
            # значение из формы (mortgageCourtNameGenitive — «якорь» справочника,
            # гарантированно верная форма); иначе склоняем название суда морфологией.
            court_gen = (cleaned_data.get("mortgageCourtNameGenitive") or "").strip()
            if not court_gen:
                court_src = cleaned_data.get("mortgageCourtName002") or cleaned_data.get("courtName") or ""
                court_gen = self._court_name_to_genitive(court_src)
            if court_gen:
                cleaned_data["mortgageCourtNameGenitive"] = court_gen
                field_mapping["mortgageCourtNameGenitive"] = "002.1"
                logger.info(f"Родительный падеж названия суда для [002.1]: {court_gen}")
            # Новые маркеры суда/извещения (спека §2, §3.2): эл. почта, сайт, дата
            # исходящего письма. Поля приходят с формы плоскими editedFields.
            field_mapping["courtEmail"] = "1300"
            field_mapping["courtSite"] = "1301"
            field_mapping["noticeDate"] = "1310"
            # [1304] УИД дела, [1306] категория дела — только с формы, источника в
            # заявлении нет. [1307] город вынесения акта выводим из названия суда
            # («Октябрьский районный суд г. Ростова-на-Дону» → «г. Ростов-на-Дону»):
            # отдельного поля на форме нет, а без маркера зачистка резала соседнюю
            # дату (см. _is_clause_boundary).
            field_mapping["caseUid1304"] = "1304"
            field_mapping["caseCategory1306"] = "1306"
            field_mapping["actCity1307"] = "1307"
            # [7] дата решения. Форма пишет «Дату принятия решения» в общее поле
            # date (оттуда же берётся [66] для определений), а [7] завязан на
            # courtDecisionDate — без бэкфилла маркер оставался пустым и уносил
            # с собой «г.» перед городом («14.08.2026 г. Новороссийск» → «Новороссийск»).
            if not cleaned_data.get("courtDecisionDate") and cleaned_data.get("date"):
                cleaned_data["courtDecisionDate"] = cleaned_data["date"]
                logger.info(f"[7] дата решения из поля date: {cleaned_data['date']}")
            # Маркеры, которые есть в шаблонах, но до сих пор не были заведены. Пустой
            # маркер не просто не заполняется — зачистка уносит вместе с ним соседнюю
            # фразу, поэтому дыры в маппинге дороже, чем кажутся.
            field_mapping["forfeitInterest1362"] = "1362"       # неустойка за просроченные проценты
            field_mapping["stateDutyLocalBudget1363"] = "1363"  # госпошлина в доход местного бюджета
            field_mapping["milCzzContractNumber"] = "1378"      # № договора ЦЖЗ (военная ипотека)
            field_mapping["milCzzContractDate"] = "1379"        # дата договора ЦЖЗ
            field_mapping["creditorBranchAddress1443"] = "1443"  # адрес филиала истца
            if not cleaned_data.get("actCity1307"):
                city = self._city_from_court_name(cleaned_data.get("courtName"))
                if city:
                    cleaned_data["actCity1307"] = city
                    logger.info(f"Город вынесения акта [1307] из названия суда: {city}")
            # [001] адрес суда: форма шлёт courtAddress, маркер завязан на
            # mortgageCourtAddress001 — бэкфилл, чтобы шапка извещения заполнялась.
            if not cleaned_data.get("mortgageCourtAddress001") and cleaned_data.get("courtAddress"):
                cleaned_data["mortgageCourtAddress001"] = cleaned_data["courtAddress"]
            # [99] дата+время заседания: нормализуем ЗАРАНЕЕ (datetime-local
            # «2026-08-08T20:42» → «08.08.2026 20:42»), иначе не-анкорная замена дат
            # оставляет ISO-разделитель «T» в акте («08.08.2026T20:42»).
            _hearing = str(cleaned_data.get("courtHearingDateTime99") or "").strip()
            if "T" in _hearing:
                cleaned_data["courtHearingDateTime99"] = self._normalize_date_format(_hearing)
            # Предмет ипотеки — новые маркеры (спека §2 «Предмет ипотеки»).
            field_mapping["mortgageCadastralNumber1226"] = "1226"
            field_mapping["mortgagePropertyAddress1227"] = "1227"
            field_mapping["mortgageNpcStrategy1228"] = "1228"
            field_mapping["mortgageEgrnRecord1229"] = "1229"
            field_mapping["mortgageEgrnRecordDate1230"] = "1230"
            field_mapping["mortgageDduContract1231"] = "1231"
            field_mapping["mortgageDduDate1232"] = "1232"
            field_mapping["mortgagePropertyArea1233"] = "1233"
            field_mapping["mortgageSaleMethod1234"] = "1234"
            # ЦЖЗ / Росвоенипотека [1370]-[1377]: данных в заявлении нет — юрист вводит
            # их вручную в финблоке формы (военная ипотека). Ключи mil* — как на фронте.
            field_mapping["milPrincipalCzz"] = "1370"      # осн. долг по ЦЖЗ
            field_mapping["milInterestRate"] = "1371"      # процентная ставка
            field_mapping["milPenaltyRate"] = "1372"       # ставка пени
            field_mapping["milInterestPeriodFrom"] = "1373"  # период начисления процентов с
            field_mapping["milInterestPeriodTo"] = "1374"    # период по
            field_mapping["milLoanInterest"] = "1375"      # проценты за пользование займом
            field_mapping["milPenaltySum"] = "1376"        # пени
            field_mapping["milTotalClaim"] = "1377"        # общая сумма взыскания
            field_mapping["cjzClaimant1381"] = "1381"      # ФГКУ Росвоенипотека (взыскатель)
            # Для ипотеки используем mortgageDebtorName или debtorName вместо applicantName для [2]
            def strip_ooo(name: str) -> str:
                """Remove ООО/Общество с ограниченной ответственностью prefix to leave only the org name."""
                if not name:
                    return name
                trimmed = name.strip(' «»"')
                match = re.match(
                    r'^(?:ООО|Общество\s+с\s+ограниченной\s+ответственностью)\s*[«"]?(.+?)[»"]?$',
                    trimmed,
                    re.IGNORECASE,
                )
                if match:
                    return match.group(1).strip(' «»"')
                return trimmed

            # Для маркеров [2], [2.1], [2.2] сохраняем ОПФ (ООО, АО и т.д.) вместе с названием организации
            mortgage_debtor_name = cleaned_data.get("mortgageDebtorName", "")
            debtor_name = cleaned_data.get("debtorName", "")
            # Обновляем значения в данных, сохраняя ОПФ для маркеров
            if mortgage_debtor_name:
                cleaned_data["mortgageDebtorName"] = mortgage_debtor_name
            if debtor_name:
                cleaned_data["debtorName"] = debtor_name
            current_applicant_name = cleaned_data.get("applicantName", "")

            
            field_mapping.pop("applicantName", None)

            # Также убираем applicantNameGenitive если оно содержит "суд"
            applicant_name_genitive = cleaned_data.get("applicantNameGenitive", "")
            if applicant_name_genitive and "суд" in applicant_name_genitive.lower():
                field_mapping.pop("applicantNameGenitive", None)
                logger.warning(f"applicantNameGenitive содержит 'суд' ({applicant_name_genitive}), не используем для [2.1]")

            if mortgage_debtor_name and "," in mortgage_debtor_name:
                # Несколько должников: имя и падежи уже склеены, пословное склонение не делаем.
                logger.info("Несколько должников (mortgage) — пропускаем пословное склонение")
            elif mortgage_debtor_name and "суд" not in mortgage_debtor_name.lower():
                logger.info(f"Используем mortgageDebtorName для [2]: {mortgage_debtor_name}")
                # Используем pymorphy для преобразования в разные падежи
                try:
                    # Родительный [2.1] — только при спец-условии (сохраняем поведение).
                    if applicant_name_genitive and "суд" in applicant_name_genitive.lower():
                        genitive_name = self._decline_person_name(mortgage_debtor_name, "gent")
                        cleaned_data["applicantNameGenitive"] = genitive_name
                        field_mapping["applicantNameGenitive"] = "2.1"
                        logger.info(f"Преобразовано mortgageDebtorName в родительный падеж для [2.1]: {genitive_name}")

                    # Дательный [2.2] — с учётом женского рода (Нуриева -> Нуриевой).
                    dative_name = self._decline_person_name(mortgage_debtor_name, "datv")
                    cleaned_data["mortgageDebtorNameDative"] = dative_name
                    field_mapping["mortgageDebtorNameDative"] = "2.2"
                    # Творительный [2.3] «заключённый между … и <должник>»: для ипотеки
                    # это ДОЛЖНИК, а не ЮЛ/суд из applicantNameInstrumental — перезаписываем.
                    cleaned_data["applicantNameInstrumental"] = self._decline_person_name(mortgage_debtor_name, "ablt")
                    # Представитель истца теперь [1440], ответчику [2.2] он больше не мешает.
                    logger.info(f"Преобразовано mortgageDebtorName в дательный падеж для [2.2]: {dative_name}")
                except Exception as e:
                    logger.warning(f"Не удалось преобразовать mortgageDebtorName в падежи: {e}")
            elif debtor_name and "," in debtor_name:
                # Несколько должников: имя и падежи уже склеены, пословное склонение не делаем.
                cleaned_data["mortgageDebtorName"] = debtor_name
                logger.info("Несколько должников (debtorName) — пропускаем пословное склонение")
            elif debtor_name and "суд" not in debtor_name.lower() and len(debtor_name) < 100:
                # Если mortgageDebtorName не найден, но есть подходящий debtorName, используем его
                cleaned_data["mortgageDebtorName"] = debtor_name
                logger.info(f"Используем debtorName для [2]: {debtor_name}")
                # Преобразуем в разные падежи
                try:
                    # Родительный [2.1] — только при спец-условии (сохраняем поведение).
                    if applicant_name_genitive and "суд" in applicant_name_genitive.lower():
                        genitive_name = self._decline_person_name(debtor_name, "gent")
                        cleaned_data["applicantNameGenitive"] = genitive_name
                        field_mapping["applicantNameGenitive"] = "2.1"
                        logger.info(f"Преобразовано debtorName в родительный падеж для [2.1]: {genitive_name}")

                    # Дательный [2.2] — с учётом женского рода (Нуриева -> Нуриевой).
                    dative_name = self._decline_person_name(debtor_name, "datv")
                    cleaned_data["mortgageDebtorNameDative"] = dative_name
                    field_mapping["mortgageDebtorNameDative"] = "2.2"
                    # Творительный [2.3] «заключённый между … и <должник>».
                    cleaned_data["applicantNameInstrumental"] = self._decline_person_name(debtor_name, "ablt")
                    logger.info(f"Преобразовано debtorName в дательный падеж для [2.2]: {dative_name}")
                except Exception as e:
                    logger.warning(f"Не удалось преобразовать debtorName в падежи: {e}")
            elif current_applicant_name and "суд" in current_applicant_name.lower():
                logger.warning(f"applicantName содержит 'суд' ({current_applicant_name}), не используем для [2]. mortgageDebtorName: {mortgage_debtor_name}, debtorName: {debtor_name[:100] if debtor_name else 'None'}")
            else:
                logger.warning(f"Не удалось найти правильное ФИО ответчика. mortgageDebtorName: {mortgage_debtor_name}, debtorName: {debtor_name[:100] if debtor_name else 'None'}, applicantName: {current_applicant_name[:100] if current_applicant_name else 'None'}")

            # НАДЁЖНАЯ гарантия [2]/[2.1]/[2.2]/[2.3]: ветки выше заполняют падежи не
            # всегда ([2.1] — только «при спец-условии»; несколько должников —
            # склонение пропускается; пустой flat mortgageDebtorName). Пустой [2.2]
            # уносит контекст-чисткой «[989] к [2.2] о расторжении…» вместе с истцом.
            # Берём лучший источник имени и склоняем ПОИМЁННО (несколько — через запятую).
            best_name = (mortgage_debtor_name or debtor_name or "").strip()
            if not best_name:
                cand = (cleaned_data.get("applicantName") or "").strip()
                if cand and "суд" not in cand.lower():
                    best_name = cand
            if best_name and "суд" not in best_name.lower():
                def _decline_multi(nm: str, case: str) -> str:
                    return ", ".join(
                        self._decline_person_name(part.strip(), case)
                        for part in nm.split(",") if part.strip()
                    )
                if not cleaned_data.get("mortgageDebtorName"):
                    cleaned_data["mortgageDebtorName"] = best_name
                    field_mapping["mortgageDebtorName"] = "2"
                if field_mapping.get("applicantNameGenitive") != "2.1":
                    cleaned_data["applicantNameGenitive"] = _decline_multi(best_name, "gent")
                    field_mapping["applicantNameGenitive"] = "2.1"
                if not cleaned_data.get("mortgageDebtorNameDative"):
                    cleaned_data["mortgageDebtorNameDative"] = _decline_multi(best_name, "datv")
                    field_mapping["mortgageDebtorNameDative"] = "2.2"
                inst = (cleaned_data.get("applicantNameInstrumental") or "")
                if not inst or "суд" in inst.lower():
                    cleaned_data["applicantNameInstrumental"] = _decline_multi(best_name, "ablt")
            if self._is_award_mortgage_decision(cleaned_data) or self._is_full_mortgage_decision(cleaned_data):
                debtors = cleaned_data.get("debtors") or (cleaned_data.get("fields") or {}).get("debtors") or []
                names = [str(debtor.get("name") or "").strip() for debtor in debtors
                         if isinstance(debtor, dict) and str(debtor.get("name") or "").strip()]
                if len(names) > 1:
                    # Поле первого ответчика не должно затирать список из формы.
                    for field, grammeme, marker in (
                        ("mortgageDebtorNameDative", "datv", "2.2"),
                        ("applicantNameInstrumental", "ablt", "2.3"),
                    ):
                        cleaned_data[field] = ", ".join(
                            self._decline_person_name(name, grammeme) for name in names
                        )
                        field_mapping[field] = marker
        return field_mapping

    def _court_name_to_case(self, name: str, grammeme: str, agree_gender: str = None) -> str:
        """Название суда → заданный падеж (grammeme pymorphy: 'gent'/'datv'/'loct'/…).
        Одно поле формы (именительный) → любой падеж для акта. Склоняем пословно
        прилагательные и слово «суд» (до него включительно); хвост (город,
        «г. Ростова-на-Дону») оставляем как есть — иначе морфология искажает топоним.
        Fallback — исходное слово, если pymorphy не разобрал. Регистр первого
        символа каждого слова сохраняем.

        agree_gender ('masc'/'femn'/'neut') — навязать род прилагательным, чтобы они
        согласовались с «суд» (муж.). pymorphy в отрыве иногда берёт женский разбор
        «областной» → не склоняет; с agree_gender='masc' даёт «областного». По
        умолчанию None — прежнее поведение (golden не затрагивается)."""
        if not name or not name.strip():
            return name
        try:
            from pymorphy3 import MorphAnalyzer
            morph = MorphAnalyzer()
        except Exception as e:
            logger.warning(f"pymorphy недоступен для склонения суда: {e}")
            return name
        words = name.split()
        result: list = []
        inflect_done = False
        for word in words:
            if inflect_done:
                result.append(word)
                continue
            parsed = morph.parse(word)[0]
            grammemes = {grammeme}
            # Прилагательные согласуем по роду с «суд», иначе pymorphy может оставить
            # «областной» в женском разборе несклонённым.
            if agree_gender and "ADJF" in parsed.tag:
                grammemes = {grammeme, agree_gender, "sing"}
            form = parsed.inflect(grammemes)
            inflected = form.word if form else word
            if word[:1].isupper():
                inflected = inflected[:1].upper() + inflected[1:]
            result.append(inflected)
            # После слова с леммой «суд» склонение прекращаем (город — как есть).
            if parsed.normal_form == "суд":
                inflect_done = True
        return " ".join(result)

    def _court_name_to_genitive(self, name: str) -> str:
        """Родительный падеж названия суда («…районного суда…»).

        Род навязываем: без него pymorphy брал женский разбор и оставлял
        «Шалинского городской суда».
        """
        return self._court_name_to_case(name, "gent", agree_gender="masc")

    # Город в названии суда стоит в родительном («…суд г. Ростова-на-Дону»), а в
    # шапке акта нужен именительный («г. Ростов-на-Дону»).
    # Без IGNORECASE: заглавная буква — единственный признак, отличающий название
    # города от продолжения слова («города Ростова-на-Дону» иначе даёт «ород»).
    _COURT_CITY_RE = re.compile(r"(?:\bг\.|\bгор\.|\bгород[аеу]?\b)\s*([А-ЯЁ][А-Яа-яЁё\-]*)")

    def _city_from_court_name(self, court_name: Optional[str]) -> str:
        """Город вынесения акта ([1307]) из названия суда.

        Отдельного поля на форме нет, а маркер есть во всех решениях и в длинном
        определении. Пустой маркер опаснее неточного: зачистка уносила вместе с
        ним соседнюю дату, поэтому выводим город из того, что уже заполнено.
        """
        match = self._COURT_CITY_RE.search(str(court_name or ""))
        if not match:
            return ""
        source = match.group(1)
        nominative = self._court_name_to_case(source, "nomn") or source
        # pymorphy возвращает всё строчными («ростов-на-дону»), а в шапке акта
        # нужен исходный регистр. Переносим его по частям через дефис: «на»
        # остаётся строчной, «Дону» — заглавной.
        src_parts = source.split("-")
        out_parts = nominative.split("-")
        if len(src_parts) == len(out_parts):
            out_parts = [
                part.capitalize() if src[:1].isupper() else part
                for part, src in zip(out_parts, src_parts)
            ]
            nominative = "-".join(out_parts)
        elif source[:1].isupper():
            nominative = nominative.capitalize()
        return f"г. {nominative}"

    # Поля-имена и поля-адреса, которым правим регистр. Списки явные: рядом
    # лежат objectName и description — там проза, её трогать нельзя.
    _CASE_NAME_FIELDS = (
        "applicantName", "applicantNameGenitive", "applicantNameDative",
        "applicantNameInstrumental", "applicantNameAccusative",
        "debtorName", "creditorName", "managerName", "notaryName", "kfhHeadName",
        "mortgageDebtorName", "mortgageDebtorNameDative",
        "mortgageRepresentative22", "respondentRepresentativeName", "thirdPartyName25",
        # Судья и ведущий протокол: оба попадают под склонение по контексту
        # маркера, поэтому регистр правим до него.
        "judge", "judgeFullName", "substituteJudge", "substituteJudgeFullName", "authorName",
    )
    _CASE_ORG_FIELDS = ("legalShortName", "sroName")
    _CASE_ADDRESS_FIELDS = (
        "birthPlace", "applicantAddress", "debtorAddress", "creditorAddress",
        "creditorPostalAddress", "creditorBranchAddress1443", "managerAddress",
        "notaryAddress", "thirdPartyAddress", "mortgagePropertyAddress1227",
    )

    def _normalize_value_cases(self, cleaned_data: Dict[str, Any]) -> None:
        """Регистр имён и адресов к обычному виду: «ИВАНОВ ИВАН» в «Иванов Иван»."""
        # Нумерованные слоты заинтересованных лиц и ответчиков по ипотеке.
        name_fields = list(self._CASE_NAME_FIELDS)
        address_fields = list(self._CASE_ADDRESS_FIELDS)
        for idx in range(1, self.MAX_INTERESTED_SLOTS + 1):
            name_fields.append(f"interestedName25_{idx}")
            address_fields.append(f"interestedAddress54_{idx}")
            name_fields += [f"mortgageResp{p}_{idx}" for p in ("Nom1400", "Gen1401", "Dat1402")]
            address_fields.append(f"mortgageRespAddr1403_{idx}")

        правила = (
            [(f, normalize_name_case, {}) for f in name_fields]
            + [(f, normalize_name_case, {"как_организацию": True}) for f in self._CASE_ORG_FIELDS]
            + [(f, normalize_address_case, {}) for f in address_fields]
        )
        for field_name, функция, опции in правила:
            value = cleaned_data.get(field_name)
            if not value or not isinstance(value, str):
                continue
            # ФНС-кредитор — не имя, а название с аббревиатурами (ИФНС/УФНС):
            # оно уже канонизировано справочником, править нечего.
            if field_name == "creditorName" and cleaned_data.get("_fnsCreditor"):
                continue
            normalized = функция(value, **опции)
            if normalized != value:
                cleaned_data[field_name] = normalized
                logger.info(f" Нормализован регистр {field_name}: '{value}' -> '{normalized}'")

    def _base_field_mapping(self) -> Dict[str, str]:
        """Базовый маппинг полей данных на номера маркеров шаблона
        ([1], [2], [2.1], [13]…). Возвращает свежий словарь (вызывающий код
        его мутирует под ипотеку/типы). Вынесено из replace_document_data
        без изменения поведения (gen-golden).
        """
        field_mapping = {
            "caseNumber": "1",           # [1] - Номер дела
            "courtName": "0",            # [0] - Название суда (арбитражный суд области/края/республики)
            "mortgageCourtAddress001": "001",  # [001] - Адрес суда (ипотека)
            # [002] (наименование суда) снят: по ипотека_маркера.md разд. 1 суд — это [0].
            # Родительный падеж [002.1] остаётся, он живёт в определениях о принятии.
            "applicantName": "2",        # [2] - ФИО должника
            "applicantNameGenitive": "2.1",  # [2.1] - ФИО должника в родительном падеже
            "applicantNameInstrumental": "2.3",  # [2.3] - ФИО должника в творительном падеже
            "applicantNameAccusative": "2.4",  # [2.4] - ФИО должника в винительном падеже
            "mortgageRepresentative22": "1440",  # [1440] - Представитель истца ФИО (ипотека, спека)
            "respondentRepresentativeName": "1445",  # [1445] - Представитель ответчика ФИО (ипотека)
            "birthDate": "3",            # [3] - Дата рождения
            "birthPlace": "3.1",        # [3.1] - Город/место рождения
            "inn": "4",                  # [4] - ИНН
            "ogrnip": "4.1",             # [4.1] - ОГРНИП индивидуального предпринимателя
            "snils": "5",                # [5] - СНИЛС
            "applicantAddress": "6",     # [6] - Адрес регистрации
            "courtDecisionDate": "7",    # [7] - Дата решения суда
            "managerName": "8",          # [8] - ФИО финансового управляющего
            "managerInn": "41",           # [41] - ИНН финансового управляющего
            "managerAddress": "42",       # [42] - Почтовый адрес финансового управляющего
            "messageNumber": "9",        # [9] - Номер сообщения ЕФРСБ
            "efirsbPublicationDate": "11",  # [11] - Дата публикации на сайте ЕФРСБ
            "kommersantNumber": "67",    # [67] - Номер газеты «Коммерсантъ»
            "kommersantDate": "68",      # [68] - Дата газеты «Коммерсантъ»
            "cpCaseDate": "554",         # [554] - Дата из номера CP-Case
            "debtSnapshotDate88": "88",  # [88] - Дата состояния задолженности (для инициирования ЮЛ)
            "lastTaxReportDate": "82",         # [82] - Дата последней налоговой отчётности (отсутствующий)
            "lastAccountingReportDate": "83",  # [83] - Дата последней бухгалтерской отчётности (отсутствующий)
            "lastAccountOperationDate": "84",  # [84] - Дата последней операции по счетам (отсутствующий)
            "notaryName": "43",          # [43] - ФИО нотариуса (умерший)
            "notaryAddress": "43.1",     # [43.1] - Адрес нотариуса (умерший)
            "deathDate": "45",           # [45] - Дата смерти должника
            "deathCertificate": "46",    # [46] - Номер/реквизиты свидетельства о смерти
            "totalDebt": "12",           # [12] - Общая сумма долга
            "sroName": "987",            # [987] - Название СРО (саморегулируемая организация)
            "creditorName": "989",       # [989] - Название кредитора
            "creditorAddress": "988",    # [988] - Юридический адрес кредитора
            # [995] — почтовый адрес кредитора. В заявлении не ищется: вводится вручную.
            "creditorPostalAddress": "995",
            "creditorOgrn": "990",       # [990] - ОГРН кредитора
            "creditorInn": "991",        # [991] - ИНН кредитора
            # Исключаем старые поля, чтобы не конфликтовать с новыми
            # "principalDebt": "13",     # [13] - Основной долг (старое поле)
            # "interest": "14",          # [14] - Проценты (старое поле)
            # "forfeit": "15",           # [15] - Неустойка (старое поле)
            # "stateDuty": "16",         # [16] - Госпошлина (старое поле)
            "principalDebt13": "13",     # [13] - Основной долг из блока "ПРОСИТ СУД"
            "principalDebt": "13",       # [13] - Основной долг (общее поле)
            "loanDebt": "13",           # [13] - Ссудная задолженность (синхронизируется с principalDebt)
            "interest14": "14",          # [14] - Проценты из блока "ПРОСИТ СУД"
            "interest": "14",            # [14] - Проценты (общее поле)
            "forfeit15": "15",           # [15] - Неустойка из блока "ПРОСИТ СУД"
            "forfeit": "15",             # [15] - Неустойка (общее поле)
            "penalties": "15",           # [15] - Штрафные санкции (синоним неустойки)
            # ФНС (уполномоченный орган): суммы по очередям реестра требований кредиторов.
            # Недоимка по очередям [34.1]/[34.2]/[34.3]; штрафы 3-й очереди [26];
            # пени 3-й очереди [27]; основной долг (ЮЛ/субсидиарка) [13].
            # Эти поля есть только в ФНС-заявлениях, поэтому обычным актам не мешают.
            "fnsQ1Arrears": "34.1",      # [34.1] - Недоимка 1-й очереди
            "fnsQ2Arrears": "34.2",      # [34.2] - Недоимка 2-й очереди
            "fnsQ3Arrears": "34.3",      # [34.3] - Недоимка 3-й очереди
            "fnsQ3Penalties": "26",      # [26]  - Штрафы (3-я очередь)
            "fnsQ3Forfeit": "27",        # [27]  - Пени (3-я очередь)
            "fnsQ3LoanDebt": "13",       # [13]  - Основной долг (ФНС ЮЛ/субсидиарка)
            "stateDuty16": "16",         # [16] - Банкротная госпошлина
            "stateDuty": "16",           # [16] - Банкротная госпошлина (общее поле)
            "loanStateDuty17": "17",     # [17] - Ссудная госпошлина
            "objectionsDeadline18": "18",  # [18] - Установка срока на предоставление возражений
            "considerationDeadline19": "19",  # [19] - На рассмотрение заявления в срок
            # [19.1] - тот же срок прописью («19 мая 2025 года») для шапки резолютивки
            "considerationDeadline19Words": "19.1",
            "withoutMovementDeadline20": "20",  # [20] - Срок для оставления без движения
            "authorName": "29",          # [29] - ФИО секретаря/помощника судьи
            "separateDisputeNumber22": "22",  # [22] - Номер обособленного спора
            "applicationReceiptDate23": "23",  # [23] - Дата поступления заявления в суд (согласно штампу)
            "courtSubmissionDate24": "24",     # [24] - Дата направления в суд
            "courtHearingDateTime99": "99",    # [99] - Дата и время судебного заседания
            "substituteJudge": "416",
            "judge": "415",              # [415] - Судья
            "date": "DATE",              # [DATE] - Дата (пользовательская)
            "mortgagePeriodStart120": "120",   # [120] - Начало расчетного периода (ипотека)
            "mortgagePeriodEnd121": "121",     # [121] - Конец расчетного периода (ипотека)
            "bankCommission": "122",           # [122] - Комиссия Банка (сумма)
            # Ипотека, новая схема маркеров (ипотека_маркера.md). Значения приходят
            # с формы «Ипотека», в разборе заявления их нет.
            "noticeDate": "1310",              # [1310] - Дата извещения (дата исходящего в шапке)
            "claimResolutionText": "888",      # [888] - Исход по иску (из claimResolution)
            "claimPartialDenialText": "889",   # [889] - Отказ в остальной части (только «частично»)
            "mortgageCollateralDescription1221": "1221",  # [1221] - Описание предмета залога
            # Специальная дата для юр. инициирования конкурсного (ликвидируемый) — маркер [5555]
            "liquidationRecordDate5555": "5555",
            "liquidatorName": "5556",                    # [5556] - ФИО ликвидатора
            "liquidationApplicationNumber": "5557",      # [5557] - Номер сообщения о ликвидации
            "liquidationDate": "5558",                    # [5558] - Дата сообщения о ликвидации
            "mortgageStartPriceDecision1222": "1222",     # [1222] - Цена продажи из резолютивной части
            "mortgageAppraisalReport1223": "1223",        # [1223] - Отчет об оценке
            "mortgageCollateralValue1224": "1224",        # [1224] - Рыночная стоимость залога
            "mortgageStartingPrice1225": "1225",          # [1225] - Начальная цена продажи
            "contractDate": "100",       # [100] - Дата кредитного договора
            "contractNumber": "110",     # [110] - Номер кредитного договора
            "creditAmount": "1000",      # [1000] - Сумма кредита
            "creditTermMonths": "1001",  # [1001] - Срок кредита (в месяцах)
            "creditInterestRate": "1002",  # [1002] - Процентная ставка по кредиту
            "creditPenaltyRate": "1003",   # [1003] - Ставка неустойки
            "debtSnapshotDate": "1004",    # [1004] - Дата расчета задолженности
            "currentDate": "777",        # [777] - Текущая дата формирования акта
            # Поля залога для ИП
            "ipCollateralContractNumber": "0005",  # [0005] - Номер договора залога (ИП)
            "ipCollateralContractDate": "0006",   # [0006] - Дата договора залога (ИП)
            "ipCollateralClaimAmount": "0007",    # [0007] - Сумма требований в реестре (ИП)
            "penalty0071": "0071",                # [0071] - Неустойка в обязательстве по залогу
            "other35": "35",                      # [35] - Иное
            "currentInterest36": "36",            # [36] - Срочные проценты на основной долг
            "currentInterestOverdue37": "37",    # [37] - Срочные проценты на просроченный основной долг
            "reason86": "86",                     # [86] - Причина (для актов "Отложение", "Возврат", "Определение Б/Д иное")
            "forParties87": "87",                 # [87] - Для сторон (для актов "Отложение", "Возврат", "Определение Б/Д иное")
            "courtRequests85": "85",              # [85] - Запросы суда (для актов "Отложение", "Определение о принятии", "Принятие после Б/Д")
            "ppDepositDate80": "80",              # [80] - Дата ПП депозит
            "ppStateDutyDate81": "81",            # [81] - Дата ПП ГП
            "thirdPartyName25": "25",             # [25] - Название/ФИО третьего лица
            # Семья должника-самобанкрота: супруг(а), дети, орган опеки.
            "spouseName": "1500",                 # [1500] - ФИО супруга(и)
            "spouseNameInstrumental": "1500.3",   # [1500.3] - ФИО супруга(и) в творительном падеже
            "spouseBirthDate": "1501",            # [1501] - Дата рождения супруга(и)
            "spouseAddress": "1502",              # [1502] - Адрес регистрации супруга(и)
            "marriageDate": "1503",               # [1503] - Дата заключения брака
            "marriageCertificate": "1504",        # [1504] - Серия и номер свидетельства о браке
            "marriageAuthority": "1505",          # [1505] - Орган, выдавший свидетельство о браке
            "vehicleDescription": "1530",         # [1530] - Транспортное средство должника
            "guardianshipName": "1520",           # [1520] - Наименование органа опеки
            "guardianshipAddress": "1521",        # [1521] - Адрес органа опеки
            # Слоты несовершеннолетних детей: [1510.x] ФИО, [1511.x] дата рождения,
            # [1512.x] свидетельство о рождении, [1513.x] дата свидетельства.
            **{
                f"child{field}_{idx}": f"{marker}.{idx}"
                for idx in range(1, 6)
                for field, marker in (
                    ("Name", "1510"), ("BirthDate", "1511"),
                    ("Certificate", "1512"), ("CertificateDate", "1513"),
                )
            },
            # Заинтересованные лица = наследники = третьи лица (лица равны, один пул):
            # [25.x] ФИО, [52.x] дата рождения, [54.x] адрес регистрации.
            # [53.x] (место рождения) не мапится — данных нет, маркер вычищается.
            **{
                f"interested{field}_{idx}": f"{marker}.{idx}"
                for idx in range(1, 6)
                for field, marker in (("Name25", "25"), ("BirthDate52", "52"), ("Address54", "54"))
            },
            # Ипотека: поименные слоты ответчиков [1400.x]-[1409.x] (спека §2).
            # Данные (mortgageResp*_{idx}) заполняются в generate() из массива debtors.
            **{
                f"mortgageResp{field}_{idx}": f"{marker}.{idx}"
                for idx in range(1, 6)
                for field, marker in (
                    ("Nom1400", "1400"), ("Gen1401", "1401"), ("Dat1402", "1402"),
                    ("Addr1403", "1403"), ("Inn1404", "1404"), ("Birth1405", "1405"),
                    ("BirthPlace1406", "1406"), ("PassSer1407", "1407"),
                    ("PassNum1408", "1408"), ("Ins1409", "1409"),
                )
            },
            # Ранее вынесенное решение другого суда (вставляется только в те акты,
            # где эти маркеры физически есть в шаблоне «не во все»).
            "priorCourtName": "90",               # [90] - Суд ранее вынесенного решения
            "priorCaseNumber": "91",              # [91] - Номер дела ранее вынесенного решения
            "priorAmount": "92",                  # [92] - Взысканная сумма по ранее вынесенному решению
            "priorDecisionDate": "93",            # [93] - Дата ранее вынесенного решения
            "priorStateDuty": "94",               # [94] - Госпошлина по ранее вынесенному (прошлому) делу
        }
        return field_mapping

    MORTGAGE_AWARDS_BOOKMARK = "MortgageAwards"
    MORTGAGE_AWARD_PARAGRAPHS = 4

    @staticmethod
    def _is_full_mortgage_decision(data: Dict[str, Any]) -> bool:
        """Полные ипотечные решения обрабатываются отдельно от резолютивок."""
        return (
            data.get("sourceDocumentType") == "mortgage_claim"
            and data.get("_current_doc_type") == "mortgage_full_decision"
        )

    def _is_civil_mortgage_decision(self, data: Dict[str, Any]) -> bool:
        """Правка относится только к резолютивке обычной ипотеки."""
        return (
            data.get("sourceDocumentType") == "mortgage_claim"
            and data.get("_current_doc_type") == "mortgage_decision"
            and self._mortgage_selection(data)["kind"] == "civil"
        )

    def _is_ddu_mortgage_decision(self, data: Dict[str, Any]) -> bool:
        """ДДУ обрабатывается отдельно от общих актов и военной ипотеки."""
        return (
            data.get("sourceDocumentType") == "mortgage_claim"
            and data.get("_current_doc_type") == "mortgage_decision"
            and self._mortgage_selection(data)["kind"] == "ddu"
        )

    def _is_award_mortgage_decision(self, data: Dict[str, Any]) -> bool:
        return self._is_civil_mortgage_decision(data) or self._is_ddu_mortgage_decision(data)

    def _apply_civil_mortgage_awards(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """Совместимый вход для обработки обычной ипотеки."""
        if self._is_civil_mortgage_decision(data):
            self._apply_mortgage_awards(doc, data)

    def _apply_mortgage_awards(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """Применяет исход иска к выделенным требованиям обычной ипотеки и ДДУ."""
        if not self._is_award_mortgage_decision(data):
            return
        resolution = str(data.get("claimResolution") or "").strip().lower()
        if resolution not in CLAIM_RESOLUTION_TEXTS:
            return

        kind = self._mortgage_selection(data)["kind"]
        selected = partial_awards(data, kind)
        body = doc.element.body
        starts = [
            node for node in body.iter(qn("w:bookmarkStart"))
            if node.get(qn("w:name")) == self.MORTGAGE_AWARDS_BOOKMARK
        ]
        if len(starts) != 1:
            raise ValueError("В резолютивке должна быть одна закладка MortgageAwards")
        start = starts[0]
        ends = [
            node for node in body.iter(qn("w:bookmarkEnd"))
            if node.get(qn("w:id")) == start.get(qn("w:id"))
        ]
        if len(ends) != 1:
            raise ValueError("Не найдена единственная граница MortgageAwards")
        end = ends[0]
        nodes = list(body.iter())
        if nodes.index(start) >= nodes.index(end):
            raise ValueError("Перепутаны границы MortgageAwards")

        def body_child(node):
            while node.getparent() is not body:
                node = node.getparent()
            return node

        first, last = body_child(start), body_child(end)
        children = list(body)
        left = children.index(first) + (first is start)
        right = children.index(last) + (last is not end)
        block = children[left:right]
        if any(node.tag != qn("w:p") for node in block):
            raise ValueError("MortgageAwards должна охватывать только абзацы")
        texts = ["".join(t.text or "" for t in node.iter(qn("w:t"))) for node in block]
        if (sum(bool(text.strip()) for text in texts) != self.MORTGAGE_AWARD_PARAGRAPHS
                or any(marker in text for text in texts for marker in ("[888]", "[889]"))):
            raise ValueError("MortgageAwards должна охватывать четыре абзаца без [888]/[889]")
        for container, boundary, before in ((first, start, True), (last, end, False)):
            if container is boundary:
                continue
            content = list(container.iter())
            at = content.index(boundary)
            outside = content[:at] if before else content[at + 1:]
            if any(node.tag == qn("w:t") and (node.text or "").strip() for node in outside):
                raise ValueError("MortgageAwards должна охватывать абзацы целиком")

        paragraphs = [node for node, text in zip(block, texts) if text.strip()]
        boundaries = [start, end]
        for name, paragraph in zip(AWARD_BOOKMARKS, paragraphs):
            inner_starts = [node for node in body.iter(qn("w:bookmarkStart"))
                            if node.get(qn("w:name")) == name]
            if not inner_starts and selected is None:
                continue
            if len(inner_starts) != 1:
                raise ValueError(f"В шаблоне должна быть одна закладка {name}")
            inner_start = inner_starts[0]
            inner_ends = [node for node in body.iter(qn("w:bookmarkEnd"))
                          if node.get(qn("w:id")) == inner_start.get(qn("w:id"))]
            if len(inner_ends) != 1:
                raise ValueError(f"Не найдена граница {name}")
            inner_end = inner_ends[0]
            # Word переставляет совпадающие границы; далее проверяются сам абзац и весь его текст.
            if nodes.index(inner_start) >= nodes.index(inner_end):
                raise ValueError(f"Перепутаны границы {name}")
            for boundary, before in ((inner_start, True), (inner_end, False)):
                owner = body_child(boundary)
                if owner is paragraph:
                    continue
                if boundary.getparent() is not body:
                    raise ValueError(f"Закладка {name} должна охватывать свой абзац")
                at = children.index(boundary)
                paragraph_at = children.index(paragraph)
                between = children[at + 1 : paragraph_at] if before else children[paragraph_at + 1 : at]
                if (
                    (before and at >= paragraph_at)
                    or (not before and at <= paragraph_at)
                    or any(node.tag not in (qn("w:bookmarkStart"), qn("w:bookmarkEnd")) for node in between)
                ):
                    raise ValueError(f"Закладка {name} должна охватывать свой абзац")
            expected_text = [node for node in paragraph.iter(qn("w:t")) if (node.text or "").strip()]
            covered_text = [
                node
                for node in nodes[nodes.index(inner_start) + 1 : nodes.index(inner_end)]
                if node.tag == qn("w:t") and (node.text or "").strip()
            ]
            if covered_text != expected_text:
                raise ValueError(f"Закладка {name} должна охватывать свой абзац")
            boundaries.extend((inner_start, inner_end))

        debt_clause, duty_clause, total_clause = (
            (DDU_DEBT_CLAUSE, DDU_DUTY_CLAUSE, DDU_TOTAL_CLAUSE)
            if kind == "ddu" else (DEBT_CLAUSE, DUTY_CLAUSE, TOTAL_CLAUSE)
        )
        recovery_edits = []
        if selected is not None:
            if not selected["debt"] and selected["duty"]:
                recovery_edits = [debt_clause, total_clause]
            elif selected["debt"] and not selected["duty"]:
                recovery_edits = [duty_clause]
            recovery_text = texts[block.index(paragraphs[1])]
            if any(len(list(pattern.finditer(recovery_text))) != 1 for pattern in recovery_edits):
                raise ValueError("В MortgageDebt не найдены границы задолженности и госпошлины")
            recovery = next(p for p in doc.paragraphs if p._p is paragraphs[1])
            for pattern in recovery_edits:
                self._regex_sub_in_paragraphs([recovery], pattern, "")
            if not selected["termination"]:
                body.remove(paragraphs[0])
            if not selected["debt"] and not selected["duty"]:
                body.remove(paragraphs[1])
            if not selected["foreclosure"]:
                body.remove(paragraphs[2])
                body.remove(paragraphs[3])

        if resolution == DENY:
            outcome_paragraphs = [
                paragraph for paragraph in doc.paragraphs
                if "[888]" in self._paragraph_text(paragraph)
            ]
            self._regex_sub_in_paragraphs(
                outcome_paragraphs, re.compile(r"^Исковые требования\b"),
                "В удовлетворении исковых требований",
            )
            self._regex_sub_in_paragraphs(
                outcome_paragraphs, re.compile(r",\s*(?=\[888\])"), " — ",
            )
            for node in block:
                body.remove(node)
        # Подстановки могут пересобрать run'ы; обе границы убираются заранее.
        for boundary in boundaries:
            boundary.getparent().remove(boundary)
        if kind == "civil" and resolution != DENY and paragraphs[1].getparent() is body:
            recovery = next(p for p in doc.paragraphs if p._p is paragraphs[1])
            self._regex_sub_in_paragraphs(
                [recovery], re.compile(r"(?<=Взыскать)\s+солидарно\b", re.I), "",
            )
            self._regex_sub_in_paragraphs(
                [recovery], re.compile(r"\s+в солидарном порядке\b", re.I), "",
            )
            if self._mortgage_selection(data)["solidary"]:
                self._regex_sub_in_paragraphs(
                    [recovery], re.compile(r"^Взыскать\s+с\b", re.I), "Взыскать солидарно с",
                )
        if kind == "civil":
            from civil_mortgage_people import fill_civil_parties
            fill_civil_parties(doc, data, self)
        if resolution != PARTIAL:
            self._remove_placeholder_phrase(doc, "[889]")
        if kind == "civil" and resolution != DENY and (selected is None or selected["foreclosure"]):
            from civil_mortgage_properties import render_civil_property_awards
            render_civil_property_awards(
                doc, paragraphs[2], paragraphs[3], data, self._normalize_date_format,
            )

    def _apply_claim_resolution(self, cleaned_data: Dict[str, Any]) -> None:
        """Готовит тексты [888] и [889] из выбора «Удовлетворение иска».

        Мутирует cleaned_data, подстановку делает общий маппинг. Вызывать ДО
        `_apply_field_mapping_replacements`, иначе поля не доедут до документа.

        Незаполненная радиогруппа — норма для не-ипотечных актов: там маркеров
        [888]/[889] в шаблоне нет, а если есть — их снимет зачистка пустых.
        """
        if self._is_award_mortgage_decision(cleaned_data):
            cleaned_data.pop("claimResolutionText", None)
            cleaned_data.pop("claimPartialDenialText", None)
        resolution = str(cleaned_data.get("claimResolution") or "").strip().lower()
        if not resolution:
            return

        text = CLAIM_RESOLUTION_TEXTS.get(resolution)
        if text is None:
            # Не молчим: фронт мог прислать новое значение радиогруппы, о котором
            # бэкенд не знает, — в акте это обернулось бы вычищенным маркером.
            logger.warning(f"⚠️ Неизвестный claimResolution: {resolution!r}, [888]/[889] не заполняем")
            return

        if resolution == DENY and self._is_award_mortgage_decision(cleaned_data):
            text = CIVIL_DENIAL_TEXT
        cleaned_data["claimResolutionText"] = text
        logger.info(f" Исход по иску [888]: {text}")

        if resolution != PARTIAL:
            return

        cleaned_data["claimPartialDenialText"] = build_partial_denial(cleaned_data.get("creditorName"))
        logger.info(" Частичное удовлетворение — заполнен абзац [889]")

    def _apply_field_mapping_replacements(self, doc: DocxDocument, cleaned_data: Dict[str, Any], field_mapping: Dict[str, str], is_mortgage_document: bool, is_ip: bool, is_physical_collateral: bool) -> None:
        """Подставляет значения полей в маркеры [N] согласно field_mapping.
        Для ипотеки — приоритетные поля и формат сумм 'руб.'; для прочих —
        спец-поля ИП/ФЛ-залога и нормализация дат. Мутирует doc. Вынесено из
        replace_document_data без изменения поведения (gen-golden).
        """
        if cleaned_data.get("contractNumber"):
            cleaned_data = {
                **cleaned_data,
                "contractNumber": self._format_contract_number_list(str(cleaned_data["contractNumber"])),
            }

        # Для ипотеки сначала заменяем приоритетные поля, чтобы избежать конфликтов
        if is_mortgage_document:
            # Приоритетные поля для ипотеки (заменяются первыми)
            # Поля старой схемы ([10]/[11]/[12]-проценты) из списка убраны вместе
            # со схемой — приоритет им больше не нужен, конфликтовать не с чем.
            priority_fields = ["mortgageDebtorName", "mortgageDebtorNameDative", "applicantNameGenitive",
                             "mortgagePeriodEnd121", "mortgagePeriodStart120"]

            # Сначала заменяем приоритетные поля
            for field_key in priority_fields:
                if field_key in cleaned_data and field_key in field_mapping and cleaned_data[field_key]:
                    field_value = cleaned_data[field_key]
                    field_number = field_mapping[field_key]
                    placeholder = f"[{field_number}]"

                    # Защита от неправильной замены [121] - только даты, не суммы
                    if field_number == "121":
                        value_str = str(field_value).strip()
                        if not re.match(r'^\d{1,2}[.,]\d{1,2}[.,]\d{4}', value_str):
                            logger.warning(f"Пропускаем замену [121] - значение '{value_str}' не похоже на дату (поле: {field_key})")
                            continue

                    formatted_value = str(field_value)
                    if self._replace_placeholder_in_doc(doc, placeholder, formatted_value):
                        logger.info(f"Заменено {placeholder} на {formatted_value} (поле: {field_key})")

            # Затем заменяем остальные поля, но пропускаем те, которые уже были заменены приоритетными
            replaced_placeholders = set()
            for field_key in priority_fields:
                if field_key in field_mapping:
                    replaced_placeholders.add(field_mapping[field_key])

            for field_key, field_value in cleaned_data.items():
                if field_key not in field_mapping or not field_value:
                    continue

                if field_key in priority_fields:
                    continue

                field_number = field_mapping[field_key]
                placeholder = f"[{field_number}]"

                if field_number in replaced_placeholders:
                    logger.debug(f"⏭Пропускаем {placeholder} - уже заменен приоритетным полем")
                    continue

                # Форматируем суммы с "руб" для ипотеки и залога
                if (field_number in ["15", "16", "1222", "1225", "0071"]
                        or (field_number == "1362" and self._is_ddu_mortgage_decision(cleaned_data))):
                    value_str = str(field_value).strip()
                    if "руб" not in value_str.lower() and value_str:
                        formatted_value = f"{value_str} руб."
                    else:
                        formatted_value = value_str
                else:
                    formatted_value = str(field_value)

                if self._replace_placeholder_in_doc(doc, placeholder, formatted_value):
                    logger.info(f"Заменено {placeholder} на {formatted_value} (поле: {field_key})")
        else:
            # Для не-ипотечных документов - обычная замена
            # Сначала принудительно заменяем важные поля для ИП и ФЛ с залогом
            if is_ip or is_physical_collateral:
                priority_fields = {
                    "birthDate": "3",
                    "snils": "5",
                    "ipCollateralContractNumber": "0005",
                    "ipCollateralContractDate": "0006",
                    "ipCollateralClaimAmount": "0007",
                    "mortgageCollateralDescription1221": "1221",  # [1221] - Описание предмета залога
                    "penalty0071": "0071",  # [0071] - Неустойка в обязательстве по залогу
                    "stateDuty16": "16"  # [16] - Банкротная госпошлина
                }
                entity_type_label = "ИП" if is_ip else "ФЛ"
                for field_key, field_number in priority_fields.items():
                    if field_key in cleaned_data and cleaned_data[field_key]:
                        value_str = str(cleaned_data[field_key]).strip()
                        if value_str.lower() in ["от", "none", "null", ""]:
                            logger.warning(f"Поле {entity_type_label} {field_key} имеет некорректное значение: {value_str}")
                            continue
                        placeholder = f"[{field_number}]"
                        formatted_value = value_str
                        if self._replace_placeholder_in_doc(doc, placeholder, formatted_value):
                            logger.info(f"Заменено {placeholder} на {formatted_value[:100]}... (поле {entity_type_label}: {field_key})")
                    else:
                        logger.warning(f"Поле {entity_type_label} {field_key} отсутствует или пустое в cleaned_data")

            for field_key, field_value in cleaned_data.items():
                if field_key not in field_mapping or not field_value:
                    continue

                field_number = field_mapping[field_key]
                placeholder = f"[{field_number}]"

                # Нормализация дат в формат DD.MM.YYYY (даты поступления, направления и т.д.)
                if field_key in ("applicationReceiptDate23", "courtSubmissionDate24"):
                    formatted_value = self._normalize_date_format(str(field_value))
                elif field_key == "courtHearingDateTime99" and str(field_value).strip():
                    # Заседание печатается словами: «14 октября 2026 года в
                    # 14 часов 58 минут». cleaned_data не меняем — из него же
                    # считается срок конкурсного производства.
                    formatted_value = format_hearing_datetime(str(field_value).strip())
                else:
                    formatted_value = str(field_value)

                if self._replace_placeholder_in_doc(doc, placeholder, formatted_value):
                    logger.info(f"Заменено {placeholder} на {formatted_value} (поле: {field_key})")

    def replace_document_data(self, doc: DocxDocument, data: Dict[str, Any]):
        """
        Заменяет данные в существующем документе, используя нумерацию [1], [2], [3] и т.д.

        Args:
            doc: Документ для замены
            data: Данные для замены
        """
        # Набор подставленных значений свой у каждого акта: иначе значение из
        # предыдущего акта подсветило бы совпавший текст шаблона.
        self._inserted_values = set()
        from judge_substitution import apply_judge_substitution
        apply_judge_substitution(doc, data, self)
        if (data.get("sourceDocumentType") == "mortgage_claim"
                and data.get("_current_doc_type") == "mortgage_decision"
                and self._mortgage_selection(data)["kind"] == "military"):
            from military_mortgage import render_military_decision
            render_military_decision(doc, data, self)
            return
        if self._is_award_mortgage_decision(data):
            original = data
            data = prepare_partial_awards(data, self._mortgage_selection(data)["kind"])
            if data is not original:
                data["totalWithDuty1360"] = self._format_amount_value(data["totalWithDuty1360"])
        self._apply_mortgage_awards(doc, data)
        expand_property_blocks(
            doc, data, self._replace_span_in_paragraph,
            self._format_amount_value, self._normalize_date_format,
        )
        self._insert_restore_term_paragraph(doc, data)
        self._apply_restore_term_narrative(doc, data)
        self._remove_zero_penalty_paragraph(doc, data)
        self._remove_self_bankruptcy_amounts_paragraph(doc, data)
        apply_family_blocks(doc, data, self)
        cleaned_data = self._prepare_replacement_data(doc, data)
        self._apply_fine_wording(doc, cleaned_data)
        # is_ip нужен ниже по методу; пролог его не возвращает — пересчёт из cleaned_data
        is_ip = "ip_enforcement" in (cleaned_data.get("sourceDocumentType") or "").lower()

        # Приоритет публикации ЕФРСБ/«Коммерсантъ» — до замены маркеров, пока текст ещё содержит [9]/[11]/[67]/[68]
        self._apply_efrsb_kommersant_priority(doc, cleaned_data)

        if cleaned_data.get("_fnsCreditor"):
            self._apply_fns_third_queue_total(doc, cleaned_data)

        field_mapping = self._base_field_mapping()

        is_mortgage_document = (cleaned_data.get("sourceDocumentType") or "").lower() == "mortgage_claim"
        is_ip_collateral = (cleaned_data.get("sourceDocumentType") or "").lower() == "ip_enforcement_statement_collateral"
        is_physical_collateral = (cleaned_data.get("sourceDocumentType") or "").lower() in ["physical_realization_collateral", "physical_restructuring_collateral", "observation_collateral", "competition_collateral"]

        self._blank_self_bankruptcy_amounts(cleaned_data, field_mapping)
        self._apply_first_creditor(cleaned_data)

        # Абзацы с текстом до вычисток: опустевшие из них удаляются в конце метода.
        filled_paragraphs: Dict[int, Any] = {}

        if is_mortgage_document:
            # Неустойка: если в заявлении её не было — убираем маркер [15] вместе с контекстом.
            self._apply_penalty_removal(doc, cleaned_data)
        else:
            filled_paragraphs = self._snapshot_filled_paragraphs(doc)
            self._apply_empty_amounts_removal(doc, cleaned_data, field_mapping, is_ip or is_physical_collateral)
            self._unwrap_org_name_markers(doc, cleaned_data)
            self._normalize_case_number_markers(doc)

        field_mapping = self._apply_debtor_name_field_mapping(cleaned_data, field_mapping, is_mortgage_document)

        # Извещение: апеллянт [1401.2] должен перечислять ВСЕХ ответчиков (в шаблоне
        # только один слот [1401.2], без [1401.1]). Собираем все слоты
        # mortgageRespGen1401_{i} через запятую в слот _2 (решение Андрея 31.07.2026).
        # Только для извещения — в резолютивках [1401.1]/[1401.2] раздельны, там не трогаем.
        if is_mortgage_document and data.get("_current_doc_type") == "mortgage_notice":
            appellants = [
                (cleaned_data.get(f"mortgageRespGen1401_{i}") or "").strip()
                for i in range(1, 6)
            ]
            appellants = [a for a in appellants if a]
            if len(appellants) > 1:
                cleaned_data["mortgageRespGen1401_2"] = ", ".join(appellants)

        # Резолютивки с представителями: блок «ответчика – [1400.2], представителя
        # ответчика [1400.2] – [1445]». Оба маркера указывают на ОДНОГО ответчика —
        # того, у кого представитель, — но слот в шаблоне жёстко второй. При
        # единственном ответчике слот 2 пуст, и зачистка уносила весь блок.
        # Подставляем в него первого ответчика.
        if is_mortgage_document and not (cleaned_data.get("mortgageRespNom1400_2") or "").strip():
            sole_respondent = (cleaned_data.get("mortgageRespNom1400_1") or "").strip()
            if sole_respondent:
                cleaned_data["mortgageRespNom1400_2"] = sole_respondent
                logger.info("Один ответчик — слот [1400.2] заполнен из [1400.1]")

        # Сырые падежные поля могут принадлежать суду или другому участнику.
        self._correct_applicant_cases(cleaned_data)

        # Нормализуем регистр перед заменой в документе: в заявлениях поля
        # приходят капсом или целиком строчными, в акте нужен обычный регистр.
        self._normalize_value_cases(cleaned_data)

        # Заменяем данные в параграфах
        logger.info("Начинаем замену данных в документе...")

        # Нормализация номера дела: убираем лишний суффикс после года (А44-1233-4/2025-4 -> А44-1233-4/2025)
        case_number = cleaned_data.get("caseNumber", "")
        if case_number:
            trailing_suffix = re.match(r'^(.+/\d{4})-\d+$', case_number.strip())
            if trailing_suffix:
                normalized = trailing_suffix.group(1)
                cleaned_data["caseNumber"] = normalized
                logger.info(f"Убран лишний суффикс в номере дела: {case_number} -> {normalized}")
                case_number = normalized

            # Паттерн для поиска дублирования: номер-номер/год-номер/год (А53-2345-4/2025-4/2025 -> А53-2345-4/2025)
            pattern = r'^([А-ЯЁA-Z0-9-]+)/(\d{4})-([А-ЯЁA-Z0-9-]+)/(\d{4})$'
            match = re.match(pattern, case_number)
            if match:
                prefix = match.group(1)
                year1 = match.group(2)
                suffix = match.group(3)
                year2 = match.group(4)
                if year1 == year2 and suffix in prefix:
                    cleaned_data["caseNumber"] = f"{prefix}/{year1}"
                    logger.info(f" Исправлено дублирование номера дела: {case_number} -> {cleaned_data['caseNumber']}")
                    case_number = cleaned_data["caseNumber"]

        # Модифицируем номер дела, если есть номер обособленного спора (только если его ещё нет в номере)
        # Формат: A99-15434/2025 -> A99-15434-4/2025. Не добавляем -4, если уже есть А44-1233-4/2025
        if cleaned_data.get("separateDisputeNumber22"):
            separate_dispute_number = str(cleaned_data.get("separateDisputeNumber22")).strip()
            case_number = cleaned_data.get("caseNumber", "")
            if case_number and separate_dispute_number:
                pattern = r'^([А-ЯЁA-Z0-9-]+)/(\d{4})$'
                match = re.match(pattern, case_number)
                if match:
                    prefix = match.group(1)
                    year = match.group(2)
                    if prefix.endswith(f"-{separate_dispute_number}"):
                        logger.info(f" Номер дела уже содержит обособленный спор: {case_number}")
                    else:
                        modified_case_number = f"{prefix}-{separate_dispute_number}/{year}"
                        cleaned_data["caseNumber"] = modified_case_number
                        logger.info(f" Номер дела модифицирован с учетом обособленного спора: {case_number} -> {modified_case_number}")
                else:
                    if '/' in case_number:
                        parts = case_number.rsplit('/', 1)
                        if len(parts) == 2 and parts[1].isdigit():
                            modified_case_number = f"{parts[0]}-{separate_dispute_number}/{parts[1]}"
                            cleaned_data["caseNumber"] = modified_case_number
                            logger.info(f"Номер дела модифицирован (альтернативный формат): {case_number} -> {modified_case_number}")
                        else:
                            logger.warning(f"Не удалось модифицировать номер дела: {case_number} (нестандартный формат)")
                    else:
                        logger.warning(f"Не удалось модифицировать номер дела: {case_number} (нет слэша с годом)")

        
        self._apply_extra_interested_persons(doc, cleaned_data)
        self._cleanup_empty_person_components(doc, cleaned_data)

        # После нормализации creditorName — он уходит в текст абзаца [889] как есть.
        self._apply_claim_resolution(cleaned_data)

        # Падежи судьи и ведущего протокол — ДО общей подстановки: та кладёт
        # значение как есть, и склонять было бы уже нечего.
        self._apply_official_name_cases(doc, cleaned_data)
        # Род глаголов тоже считаем по маркерам, пока они на месте.
        self._apply_gender_agreement(doc, cleaned_data)

        from empty_requisites import empty_value, remove_empty_requisites
        if empty_value(cleaned_data.get("creditorPostalAddress")):
            self._replace_regex_in_doc(doc, r";\s*почтовый\s+адрес:\s*\[995\]", "")

        remove_empty_requisites(doc, cleaned_data, field_mapping, self)
        self._apply_field_mapping_replacements(doc, cleaned_data, field_mapping, is_mortgage_document, is_ip, is_physical_collateral)

        # Обрабатываем обязательства (договоры) - номера 100-113
        self.replace_obligations_data(doc, cleaned_data)

        self.replace_contextual_fields(doc, cleaned_data)

        # «конкурсное производство сроком до __.__.____» — в шаблонах конкурсного
        # (ликвидируемый/отсутствующий) стоит литеральный прочерк без маркера; срок
        # берём из даты заседания [99] (только дата, без времени).
        self._apply_konkurs_srok(doc, cleaned_data)

        # Обрабатываем специальные маркеры [DATE], [415] и [66]
        date_value = cleaned_data.get("date")
        if date_value:
            if self._replace_placeholder_in_doc(doc, "[DATE]", date_value):
                logger.info(f"Заменено [DATE] на {date_value}")
            # [66] — дата определения о принятии заявления к производству в формате «___» __________ 20__ года
            date_66 = self._format_date_66(date_value)
            if date_66 and self._replace_placeholder_in_doc(doc, "[66]", date_66):
                logger.info(f"Заменено [66] на {date_66}")

        judge_value = cleaned_data.get("judge")
        if judge_value:
            if self._replace_placeholder_in_doc(doc, "[415]", judge_value):
                logger.info(f"Заменено [415] на {judge_value}")

        # Удаляем все пустые маркеры, для которых нет значений
        self._remove_empty_placeholders(doc, cleaned_data, field_mapping, doc_type=data.get("_current_doc_type"))
        if not is_mortgage_document:
            self._tidy_after_empty_markers(doc)

        # Пустой компонент требования оставляет осиротевшее «, руб. – штрафы»:
        # встречается и у ФНС по очередям, и у обычного кредитора по процентам.
        if not is_mortgage_document:
            self._cleanup_empty_fns_components(doc)

        
        if is_ip:
            self._apply_ip_debtor_wording(doc)

       
        if not is_mortgage_document:
            self._apply_secretary_wording(doc, str(cleaned_data.get("authorRole") or "").strip().lower())
            dropped = self._drop_emptied_paragraphs(doc, filled_paragraphs)
            if dropped:
                logger.info(f"Удалено абзацев, опустевших при генерации: {dropped}")


        self._postprocess_document_formatting(doc, cleaned_data)

        # Последним: замены через paragraph.text после этого шага стёрли бы выделение.
        self._highlight_empty_markers(doc)
        inserted = self._highlight_inserted_values(doc, self.INSERTED_MARK_COLOR)
        if inserted:
            logger.info(f"Подсвечено вставленных значений: {inserted}")

        from judge_substitution import finalize_judge_substitution
        finalize_judge_substitution(doc, data)

    def _apply_efrsb_kommersant_priority(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Выбираем источник в каждом абзаце до замены маркеров; даты не затрагиваем."""
        ef_any = any(str(cleaned_data.get(k) or "").strip() for k in ("messageNumber", "efirsbPublicationDate"))
        kom_any = any(str(cleaned_data.get(k) or "").strip() for k in ("kommersantNumber", "kommersantDate"))
        kom_full = all(str(cleaned_data.get(k) or "").strip() for k in ("kommersantNumber", "kommersantDate"))
        kom = re.compile(r'в\s+газете\s+[«"]?Коммерсантъ?[»"]?\s*№?\s*\[67\]\s*от\s*\[68\]', re.I)
        ef = re.compile(r'на\s+сайте\s+ЕФРСБ\s+(?:№\s*\[9\]\s*от\s*\[11\]|сообщение\s*\[11\]\s*\(сообщение\s*№\s*\)?\s*\[9\]\)?)', re.I)
        optional = re.compile(r'\[\s*на сайте ЕФРСБ\s*№\s*\[9\]\s*от\s*\[11\]\s*\]\s*', re.I)
        for par in list(self._iter_all_paragraphs(doc)):
            text = self._paragraph_text(par)
            has_ef = "[9]" in text or "[11]" in text
            has_kom = "[67]" in text or "[68]" in text
            if has_ef and has_kom:
                if kom_full or (kom_any and not ef_any):
                    match = optional.search(text)
                    if match:
                        self._replace_span_in_paragraph(par, match.start(), match.end(), "")
                else:
                    match = kom.search(text)
                    if match:
                        self._replace_span_in_paragraph(par, match.start(), match.end(), "")
                    text = self._paragraph_text(par)
                    match = optional.search(text)
                    if match:
                        self._replace_span_in_paragraph(par, match.start(), match.end(), match.group().strip()[1:-1].strip() + " ")
            elif has_kom and ef_any and not kom_full:
                match = kom.search(text)
                if match:
                    self._replace_span_in_paragraph(par, match.start(), match.end(), "на сайте ЕФРСБ № [9] от [11]")
            elif has_ef and not ef_any and kom_any:
                match = ef.search(text)
                if match:
                    self._replace_span_in_paragraph(par, match.start(), match.end(), "в газете «Коммерсантъ» № [67] от [68]")

    # Правовая форма, которую шаблон пишет перед «[маркер]» сам (под Сбербанк и ООО).
    _TEMPLATE_OPF = (
        r"(?:(?:(?:публичн|непубличн|открыт|закрыт)\w*\s+)?акционерн\w*\s+обществ\w*"
        r"|обществ\w*\s+(?:с\s+)?ограниченн\w*\s+ответственност\w*"
        r"|ООО|ПАО|НАО|ЗАО|ОАО|АО)"
    )

    def _unwrap_org_name_markers(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Если в названии организации уже есть правовая форма или кавычки, шаблонные
        «» и ОПФ вокруг маркера убираются: иначе «ООО «ООО ПКО «ФИЛБЕРТ»»»."""
        markers = []
        if not cleaned_data.get("_fnsCreditor") and has_own_legal_form(str(cleaned_data.get("creditorName") or "")):
            markers.append("989")
        if (cleaned_data.get("entityType") or "").strip().lower() == "legal" and \
                has_own_legal_form(str(cleaned_data.get("applicantName") or "")):
            markers += ["2", "2.1", "2.2", "2.3", "2.4"]
        sro = str(cleaned_data.get("sroName") or "").strip()
        if sro:
            # Название СРО начинает самостоятельное наименование: «Саморегулируемой
            # организации …», а не «саморегулируемой».
            cleaned_data["sroName"] = sro[:1].upper() + sro[1:]
            if "«" in sro or "\"" in sro:
                markers.append("987")
        self._drop_duplicate_org_prefix(doc, cleaned_data)
        if not markers:
            return
        paragraphs = list(self._iter_all_paragraphs(doc))
        for number in markers:
            escaped = re.escape(f"[{number}]")
            opf = self._TEMPLATE_OPF if number != "987" else r"(?!)"
            pattern = re.compile(rf"(?:\b{opf}\s*)?«\s*{escaped}\s*»", re.IGNORECASE)
            self._regex_sub_in_paragraphs(paragraphs, pattern, lambda m, n=number: f"[{n}]")

    # Поля-организации и их маркеры: первое слово значения бывает уже написано
    # в шаблоне перед маркером, и получалось «Ассоциация Ассоциация «СРО …»».
    _ORG_PREFIX_MARKERS = (("sroName", "987"), ("creditorName", "989"), ("applicantName", "2"))

    def _drop_duplicate_org_prefix(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Слово шаблона перед маркером снимается, если значение начинается им же."""
        paragraphs = list(self._iter_all_paragraphs(doc))
        for field, number in self._ORG_PREFIX_MARKERS:
            first = str(cleaned_data.get(field) or "").strip().split(" ")[0].strip("«\"")
            if len(first) < 5:
                continue
            pattern = re.compile(
                rf"\b{re.escape(first)}\s+(?=[«\"]?\s*\[{re.escape(number)}\])", re.IGNORECASE)
            self._regex_sub_in_paragraphs(paragraphs, pattern, lambda m: "")

    def _normalize_case_number_markers(self, doc: DocxDocument) -> None:
        """«Дело № А53-[1]/[22]» и «[1]-[22]»: в [1] приходит полный номер дела вместе
        с обособленным спором, поэтому приставка суда и [22] рядом с ним лишние."""
        pattern = re.compile(r"(?:[АA]\d{2}\s*-\s*)?\[1\](?:\s*[/-]\s*\[22\])?")
        self._regex_sub_in_paragraphs(list(self._iter_all_paragraphs(doc)), pattern, lambda m: "[1]")

    # Суммы, у которых ноль равен отсутствию: строка перечня с ними вырезается.
    _AMOUNT_MARKERS = ("13", "14", "15", "16", "17", "35", "36", "37", "0007", "0071")
    _AMOUNT_LABELS = (
        r"штраф\w*,\s*пени,\s*неустойк\w*|пени,\s*штраф\w*,\s*неустойк\w*"
        r"|(?:просроченн\w+\s+)?основн\w+\s+долг\w*|(?:просроченн\w+\s+)?процент\w*"
        r"|неустойк\w*|пени|штраф\w*|дополнительн\w+\s+услуг\w*"
        r"|плата\s+за\s+использование\s+лимита|государственн\w+\s+пошлин\w*|гос\.\s*пошлин\w*"
    )
    _AMOUNT_GENITIVE = r"основного\s+долга|(?:просроченных\s+)?процентов|неустойки"

    @staticmethod
    def _is_zero_amount(value: Any) -> bool:
        """Пусто или ноль: «0», «0,00», «0 руб.»."""
        text = str(value or "").strip().lower()
        if not text or text in ("не указано", "не указана", "none", "null"):
            return True
        digits = re.sub(r"[\s ]|руб\w*\.?", "", text).replace(",", ".")
        try:
            return float(digits) == 0
        except ValueError:
            return False

    # «О П Р Е Д Е Л И Л:» печатают с разрядкой букв, в решениях — «Р Е Ш И Л:».
    _RESOLUTION_HEAD_RE = re.compile(
        r"^(?:о\s*п\s*р\s*е\s*д\s*е\s*л\s*и\s*л|р\s*е\s*ш\s*и\s*л)\s*:?$", re.IGNORECASE)
    _RESTORE_TERM_SENTENCE = ("Восстановить срок для подачи заявления о включении [989] "
                              "в реестр требований кредиторов Должника.")
    _RESTORE_TERM_DOC_TYPES = frozenset({
        "acceptance", "acceptance_after_no_motion", "short_text",
        "rtk_inclusion", "fns_inclusion", "resolution",
    })

    # Описательная часть называет предмет заявления: «обратилось с заявлением
    # о включении…», «Заявление [989] о включении…». При восстановлении срока
    # предмет становится «о восстановлении срока и включении».
    _RESTORE_TERM_NARRATIVE = (
        (re.compile(r"(с\s+заявлением\s+)о\s+включении", re.IGNORECASE),
         r"\1о восстановлении срока и включении"),
        (re.compile(r"(Заявление\s+\[989\]\s+)о\s+включении", re.IGNORECASE),
         r"\1о восстановлении срока и включении"),
        (re.compile(r"(заявление\s+\[989\]\s+)о\s+включении", re.IGNORECASE),
         r"\1о восстановлении срока и включении"),
    )

    # Слово при сумме [15] в шаблоне всегда «неустойка». Если сумма взята из
    # штрафов, слово меняем: в заявлении это «штрафы», и юрист сверяет дословно.
    _FINE_WORDING = (
        (re.compile(r"(\[15\]\s*(?:руб\w*\.?\s*)?[–—-]\s*)неустойка", re.IGNORECASE), r"\1штрафы"),
        (re.compile(r"(\[15\]\s*(?:руб\w*\.?\s*)?)неустойки", re.IGNORECASE), r"\1штрафов"),
        (re.compile(r"(\[15\]\s*(?:руб\w*\.?\s*)?)неустойка", re.IGNORECASE), r"\1штрафы"),
    )

    def _apply_fine_wording(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """«Штрафы» вместо «неустойки» у маркера [15], когда сумма — штрафная."""
        if not cleaned_data.get("_penaltyIsFine"):
            return
        paragraphs = list(self._iter_all_paragraphs(doc))
        for pattern, replacement in self._FINE_WORDING:
            self._regex_sub_in_paragraphs(paragraphs, pattern, replacement)

    def _apply_restore_term_narrative(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """Предмет заявления в описательной части — с восстановлением срока."""
        if not data.get("restoreTermRequest"):
            return
        if data.get("_current_doc_type") not in self._RESTORE_TERM_DOC_TYPES:
            return
        paragraphs = list(self._iter_all_paragraphs(doc))
        for pattern, replacement in self._RESTORE_TERM_NARRATIVE:
            self._regex_sub_in_paragraphs(paragraphs, pattern, replacement)

    def _insert_restore_term_paragraph(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """Просил восстановить срок — суд разрешает это первым пунктом акта.
        В шаблонах такой фразы нет, поэтому абзац добавляем по образцу соседнего."""
        if not data.get("restoreTermRequest"):
            return
        if data.get("_current_doc_type") not in self._RESTORE_TERM_DOC_TYPES:
            return
        import copy

        from docx.text.paragraph import Paragraph

        paragraphs = list(self._iter_all_paragraphs(doc))
        if any("Восстановить срок для подачи заявления" in self._paragraph_text(par)
               for par in paragraphs):
            return
        for index, par in enumerate(paragraphs):
            plain = re.sub(r"\s+", " ", self._paragraph_text(par)).strip()
            if not self._RESOLUTION_HEAD_RE.match(plain):
                continue
            # Образец берём у ближайшего НЕПУСТОГО абзаца: в части шаблонов
            # сразу за «ОПРЕДЕЛИЛ:» стоит пустая строка, и её формат не годится.
            sample = par
            for candidate in paragraphs[index + 1:index + 6]:
                if candidate._element.findall(qn("w:r")) and self._paragraph_text(candidate).strip():
                    sample = candidate
                    break
            element = copy.deepcopy(sample._element)
            runs = element.findall(qn("w:r"))
            for child in list(element):
                if child.tag != qn("w:pPr") and child is not (runs[0] if runs else None):
                    element.remove(child)
            if runs:
                for node in list(runs[0]):
                    if node.tag != qn("w:rPr"):
                        runs[0].remove(node)
                text = OxmlElement("w:t")
                text.text = self._RESTORE_TERM_SENTENCE
                text.set(qn("xml:space"), "preserve")
                runs[0].append(text)
                sample._element.addprevious(element) if sample is not par else par._element.addnext(element)
            else:
                sample._element.addprevious(element) if sample is not par else par._element.addnext(element)
                Paragraph(element, doc).add_run(self._RESTORE_TERM_SENTENCE)
            return

    def _remove_zero_penalty_paragraph(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """Нет санкций в заявлении — нет и абзаца об их отдельном учёте.
        Правило общее для всех кредиторов, не только для ФНС."""
        if data.get("_current_doc_type") not in {
            "short_text", "rtk_inclusion", "fns_inclusion", "resolution",
        }:
            return

        def penalty_values(record):
            for key, value in record.items():
                if key in {"forfeit", "forfeit15", "penalties", "penalty0071"} or re.fullmatch(
                    r"fnsQ[123](?:Forfeit|Penalties)", key,
                ):
                    yield value

        values = list(penalty_values(data))
        for obligation in data.get("obligations") or []:
            if isinstance(obligation, dict):
                values.extend(penalty_values(obligation))
        # Любая ненулевая или нераспознанная сумма запрещает удаление.
        if not all(self._is_zero_amount(value) for value in values):
            return
        pattern = re.compile(
            r'В соответствии с пунктом 3 статьи 137 Федерального закона от 26\.10\.2002 '
            r'№\s*127-ФЗ «О несостоятельности \(банкротстве\)» '
            r'(?:требования об установлении \[15\] руб\. неустойки|'
            r'требование в части неустоек \(штрафов, пеней\) и иных финансовых санкций) '
            r'учесть отдельно в реестре требований кредиторов, как подлежащие удовлетворению '
            r'после погашения основной суммы задолженности и причитающихся процентов\.'
        )
        from docx.text.paragraph import Paragraph

        for element in list(doc.element.body.iter(qn("w:p"))):
            paragraph = Paragraph(element, doc)
            text = re.sub(r"\s+", " ", self._paragraph_text(paragraph)).strip()
            if not pattern.fullmatch(text):
                continue
            element = paragraph._element
            parent = element.getparent()
            if parent is not None:
                # В ячейке Word должен остаться хотя бы один абзац.
                if parent.tag == qn("w:tc") and len(parent.findall(qn("w:p"))) == 1:
                    for child in list(element):
                        if child.tag != qn("w:pPr"):
                            element.remove(child)
                else:
                    parent.remove(element)

    # «…следует включить в третью очередь реестра в соответствии с пунктом 3
    # статьи 213.27…» вместе с соседней фразой об отдельном учёте неустоек.
    _SELF_BANKRUPTCY_AMOUNTS = re.compile(
        r"следует\s+включить\s+в\s+третью\s+очередь\s+реестра\s+в\s+соответствии\s+"
        r"с\s+пунктом\s+3\s+статьи\s+213\.27",
        re.IGNORECASE,
    )

    def _remove_self_bankruptcy_amounts_paragraph(self, doc: DocxDocument, data: Dict[str, Any]) -> None:
        """В заявлении самобанкрота сумм по кредиторам нет, поэтому абзац о включении
        долга, процентов и неустойки в третью очередь не печатается вовсе."""
        if not self._is_self_bankruptcy(data):
            return
        for par in list(self._iter_all_paragraphs(doc)):
            if not self._SELF_BANKRUPTCY_AMOUNTS.search(self._paragraph_text(par)):
                continue
            element = par._element
            parent = element.getparent()
            if parent is None:
                continue
            # В ячейке и врезке Word требует хотя бы один абзац.
            if len(parent.findall(qn("w:p"))) > 1:
                parent.remove(element)
            else:
                for child in list(element):
                    if child.tag != qn("w:pPr"):
                        element.remove(child)

    # Денежные маркеры: у самобанкрота их не печатают — в заявлении должника
    # сумм по кредиторам нет, а пошлину он платит сам.
    _MONEY_MARKERS = frozenset({
        "12", "13", "14", "15", "16", "17", "26", "27", "35", "36", "37",
        "34.1", "34.2", "34.3", "0007", "0071", "1000", "1003", "122",
    })

    def _apply_first_creditor(self, cleaned_data: Dict[str, Any]) -> None:
        """В акт самобанкрота идёт только ПЕРВЫЙ кредитор из перечисленных должником:
        разбор собирает всех, но суд называет одного заявленного."""
        if not self._is_self_bankruptcy(cleaned_data):
            return
        creditors = cleaned_data.get("creditors")
        if not isinstance(creditors, list) or not creditors:
            return
        first = creditors[0] if isinstance(creditors[0], dict) else {}
        for field, key in (("creditorName", "name"), ("creditorAddress", "address"),
                           ("creditorInn", "inn"), ("creditorOgrn", "ogrn")):
            if not str(cleaned_data.get(field) or "").strip():
                cleaned_data[field] = str(first.get(key) or "").strip()
        cleaned_data["creditors"] = creditors[:1]

    def _blank_self_bankruptcy_amounts(self, cleaned_data: Dict[str, Any],
                                       field_mapping: Dict[str, str]) -> None:
        """Обнуляет суммы в самобанкротных актах: фразы с пустыми суммами уберёт
        обычная вычистка, а опустевшие абзацы — удаление пустых абзацев."""
        if not self._is_self_bankruptcy(cleaned_data):
            return
        for field, marker in field_mapping.items():
            if marker in self._MONEY_MARKERS and cleaned_data.get(field):
                cleaned_data[field] = ""

    def _marker_value(self, cleaned_data: Dict[str, Any], field_mapping: Dict[str, str],
                      number: str, priority: Dict[str, str]) -> Any:
        """Значение, которое подстановка положит в маркер: приоритетное поле, иначе
        первое непустое поле этого маркера в порядке данных (как в подстановке)."""
        for field, marker in priority.items():
            if marker == number and str(cleaned_data.get(field) or "").strip():
                return cleaned_data[field]
        for field, value in cleaned_data.items():
            if field_mapping.get(field) == number and value:
                return value
        return None

    def _remove_combined_duty_clauses(self, paragraphs, empty) -> None:
        """Разделяет две госпошлины в одной фразе, сохраняя соседний текст и run'ы."""
        if "16" not in empty and "17" not in empty:
            return
        pattern = re.compile(
            r"(?P<left>[;,]\s*)?"
            r"(?P<loan>\[17\](?:\s*руб(?:\.|л\w*)?)?\s*[–—-]\s*государственная\s+пошлина)"
            r"(?P<link>\s*[,;]\s*)"
            r"(?P<request>о\s+взыскании|взыскание)\s+с\s+должника\s+"
            r"государственной\s+пошлины\s+в\s+размере\s*\[16\]\s*руб(?:\.|л\w*\.?)?",
            re.IGNORECASE,
        )
        for par in paragraphs:
            text = self._paragraph_text(par)
            for match in reversed(list(pattern.finditer(text))):
                if "16" in empty and "17" in empty:
                    # Убираем также разделитель после последней оставшейся суммы.
                    replacement = "." if text[:match.start()].strip() else ""
                    self._replace_span_in_paragraph(par, match.start(), match.end(), replacement)
                elif "16" in empty:
                    self._replace_span_in_paragraph(par, match.start("link"), match.end(), ".")
                else:
                    # Сохраняем форматирование оставшейся суммы и меняем лишь связку.
                    self._replace_span_in_paragraph(
                        par, match.start("request"), match.end("request"), "взыскание")
                    separator = " " if match.group("left") and not match.group("left")[-1].isspace() else ""
                    self._replace_span_in_paragraph(
                        par, match.start("loan"), match.start("request"), separator)

    def _apply_empty_amounts_removal(self, doc: DocxDocument, cleaned_data: Dict[str, Any],
                                     field_mapping: Dict[str, str], has_priority: bool) -> None:
        """Пустые и нулевые суммы уходят из перечней вместе с подписью: «из них: 100 руб.
        – основной долг, 0 руб. – неустойка» -> «из них: 100 руб. – основной долг».
        Вызывать до подстановки, пока в тексте стоят маркеры."""
        priority = {"stateDuty16": "16", "ipCollateralClaimAmount": "0007", "penalty0071": "0071"} if has_priority else {}
        empty = [n for n in self._AMOUNT_MARKERS
                 if self._is_zero_amount(self._marker_value(cleaned_data, field_mapping, n, priority))]
        if not empty:
            return
        # Ноль дальше не печатается нигде: поля маркера обнуляются, зачистка пустых
        # маркеров снимет оставшиеся вхождения.
        for field, marker in field_mapping.items():
            if marker in empty and field in cleaned_data:
                cleaned_data[field] = ""

        rub = r"(?:\s*руб(?:\.|л\w*)?)?"
        dash = r"\s*[–—-]\s*"
        paragraphs = list(self._iter_all_paragraphs(doc))
        self._remove_combined_duty_clauses(paragraphs, empty)
        for number in empty:
            m_ = re.escape(f"[{number}]")
            items = [
                rf"{m_}{rub}{dash}(?:{self._AMOUNT_LABELS})",
                rf"{m_}{rub}\s+(?:{self._AMOUNT_GENITIVE})",
                rf"(?:{self._AMOUNT_GENITIVE})\s+в\s+размере\s*{m_}{rub}",
            ]
            if number == "0007":
                items = [
                    rf",?\s*из\s+них:?\s*{m_}{rub}{dash}?как\s+обеспеченн\w+\s+залогом\s+имущества\s+должника",
                    rf",?\s*из\s+них:?\s*как\s+обеспеченн\w+\s+залогом{dash}{m_}{rub}",
                ] + items
            if number == "0071":
                # Обе записи статьи: «в том числе неустойка – [0071] руб.» и
                # «в том числе [0071] руб. – неустойка».
                items = [rf",?\s*в\s+том\s+числе\s+неустойка{dash}{m_}{rub}",
                         rf",?\s*в\s+том\s+числе\s+{m_}{rub}{dash}неустойк\w*"] + items
            if number == "16":
                items = [rf"о\s+взыскании\s+с\s+должника\s+государственной\s+пошлины\s+в\s+размере\s*{m_}{rub}"] + items
            for item in items:
                pattern = re.compile(
                    # Левый контекст: разделитель перечня или его начало.
                    rf"(?P<left>,\s*|;\s*|(?:из\s+(?:них|которых)\s*:?|в\s+размере)\s*)?"
                    rf"(?P<item>{item})(?P<right>\s*[,;]\s*)?",
                    re.IGNORECASE,
                )
                self._regex_sub_in_paragraphs(paragraphs, pattern, self._drop_amount_item)
            # «требования об установлении [15] руб. неустойки учесть отдельно…» —
            # без суммы всё предложение теряет смысл.
            if number in ("15", "0071"):
                # Вторая форма — самобанкротные акты: «Требование в размере [15] руб.
                # неустойки следует включить…». Соседнее предложение об отдельном
                # учёте санкций остаётся: решение Андрея 11.11.2026.
                anchor = re.compile(
                    rf"требовани\w+\s+(?:об\s+установлении\s+(?:неустойки\s+в\s+сумме\s*)?{m_}"
                    rf"|в\s+размере\s*{m_}\s*(?:руб\w*\.?\s*)?неустойк\w*)",
                    re.IGNORECASE,
                )
                for par in paragraphs:
                    text = self._paragraph_text(par)
                    found = anchor.search(text)
                    if found:
                        start, end = self._whole_sentence_bounds(text, found.start(), found.end())
                        self._replace_span_in_paragraph(par, start, end, "")
            # Госпошлина вне перечня — отдельное предложение о судебных расходах:
            # без суммы оно целиком лишнее.
            if number in ("16", "17"):
                for par in paragraphs:
                    text = self._paragraph_text(par)
                    pos = text.find(f"[{number}]")
                    if pos >= 0:
                        start, end = self._whole_sentence_bounds(text, pos, pos + len(number) + 2)
                        self._replace_span_in_paragraph(par, start, end, "")

        # Опустевший перечень «, из них:» перед концом предложения.
        tidy = re.compile(r",?\s*из\s+(?:них|которых)\s*:?\s*(?=[.;]|$)", re.IGNORECASE)
        self._regex_sub_in_paragraphs(paragraphs, tidy, lambda m: "")

    # Конец предложения: точка, за которой пробел и заглавная (или конец абзаца).
    # Точки в датах («26.10.2002») и сокращениях («п. 3», «ст. 137») сюда не попадают.
    _SENTENCE_STOP = re.compile(r"\.(?=\s+[А-ЯЁA-Z«]|\s*$)")

    def _whole_sentence_bounds(self, text: str, start: int, end: int) -> tuple:
        """Границы целого предложения вокруг [start, end) вместе с хвостовыми пробелами."""
        left = 0
        for m in self._SENTENCE_STOP.finditer(text, 0, start):
            left = m.end()
        stop = self._SENTENCE_STOP.search(text, end)
        right = stop.end() if stop else len(text)
        while left < start and text[left].isspace():
            left += 1
        while right < len(text) and text[right].isspace():
            right += 1
        return left, right

    @staticmethod
    def _drop_amount_item(m: "re.Match") -> str:
        left, right = m.group("left") or "", m.group("right") or ""
        # Точка «руб.» в конце статьи — она же конец предложения.
        stop = "." if not right and m.group("item").endswith(".") else ""
        if left.strip() in (",", ";"):
            # Середина или конец перечня: уходит разделитель слева, правый остаётся.
            return right or stop
        if left:
            # Начало перечня («из них:», «в размере»): уходит разделитель справа.
            # Если справа не другая статья, а конец предложения — статья была
            # единственной, и вырезать подпись без суммы нельзя: оставляем зачистке.
            if not right:
                return m.group(0) if left.strip().lower().startswith("в размере") else left + stop
            return left
        return m.group(0)

    def _apply_penalty_removal(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Если в заявлении не было данных о неустойке — маркер [15] убирается вместе
        с контекстом ("[15] руб. - неустойка" / "неустойка - [15] руб." и т.п.) из
        перечислений долга, где рядом есть [13]/[14] (основной долг/проценты).

        Отдельные самостоятельные предложения про неустойку (например, "требование о
        взыскании неустойки ... подлежит удовлетворению" или "... учесть отдельно в
        реестре ...", где рядом с [15] нет [13]/[14]) НЕ трогаем — пользователь решил
        оставлять их как есть (2026-07-17, п.5). Должно вызываться до замены маркеров
        [13]/[14]/[15] на значения.
        """
        full_decision = self._is_full_mortgage_decision(cleaned_data)
        if self._is_ddu_mortgage_decision(cleaned_data) or full_decision:
            mapping = self._base_field_mapping()
            paragraphs = list(doc.paragraphs)
            for table in doc.tables:
                for row in table.rows:
                    for cell in row.cells:
                        paragraphs.extend(cell.paragraphs)
            for marker, pattern in DDU_PENALTY_CLAUSES.items():
                value = (cleaned_data.get("forfeitInterest1362") if marker == "1362"
                         else self._marker_value(cleaned_data, mapping, marker, {}))
                if self._is_zero_amount(value):
                    self._regex_sub_in_paragraphs(paragraphs, pattern, "")
            if full_decision:
                # Валюту к этим маркерам добавляет общая подстановка.
                self._regex_sub_in_paragraphs(
                    paragraphs, re.compile(r"(\[(?:15|16|1222|1225)\])\s*руб(?:лей|ля)?\.*"),
                    r"\1",
                )
            return
        civil_decision = self._is_civil_mortgage_decision(cleaned_data)
        if civil_decision:
            value = self._marker_value(cleaned_data, self._base_field_mapping(), "15", {})
            has_penalty = not self._is_zero_amount(value)
        else:
            # Ноль — это отсутствие санкции: «0,00» в поле держать строку
            # неустойки в акте не должно.
            has_penalty = any(
                not self._is_zero_amount(cleaned_data.get(key))
                for key in ("forfeit15", "forfeit", "penalties"))
        if has_penalty:
            return

        marker_pattern = re.compile(r"\[15\]")
        context_markers = ("[13]", "[14]")

        clause_pattern = re.compile(
            r"(?:,\s*)?"
            r"(?:"
            # «руб.» опциональна: часть шаблонов пишет «[15] руб. неустойки», а
            # часть — «[15] неустойки» (напр. «Решение Умерший старый»), и без
            # этого послабления слово «неустойки» оставалось в резолютивке
            # висеть без суммы: «…2 438 262,70 руб. процентов, неустойки в
            # третью очередь реестра».
            r"\[15\]\s*(?:руб\.?)?\s*[-–—]?\s*неустойк\w*(?:\s*,\s*как\s+обеспеченн\w+[^.]*)?"
            r"|"
            r"неустойк\w*\s*(?:в\s+размере|в\s+сумме)?\s*[-–—]?\s*\[15\]\s*(?:руб\.?)?"
            r")\.?",
            re.IGNORECASE,
        )

        def process_paragraphs(paragraphs):
            for paragraph in paragraphs:
                text = self._paragraph_text(paragraph) if civil_decision else paragraph.text
                if not marker_pattern.search(text):
                    continue
                if not any(marker in text for marker in context_markers):
                    # Отдельное предложение про неустойку без [13]/[14] рядом — не трогаем.
                    continue
                if civil_decision:
                    self._regex_sub_in_paragraphs([paragraph], clause_pattern, "")
                    continue
                new_text = clause_pattern.sub("", text)
                if new_text == text:
                    continue
                
                new_text = re.sub(r",\s*,", ",", new_text)
                new_text = re.sub(r"\s{2,}", " ", new_text).strip()
                new_text = re.sub(r",\s*\.\s*$", ".", new_text)
                new_text = re.sub(r",+\s*$", "", new_text).rstrip()
                if new_text and new_text[-1] not in ".;:":
                    new_text += "."
                paragraph.text = new_text

        process_paragraphs(doc.paragraphs)
        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    process_paragraphs(cell.paragraphs)

    @staticmethod
    def _format_interested_person(person: Dict[str, str]) -> str:
        """«Иванов И.И. (01.01.1980 года рождения, адрес регистрации: …)» — по образцу
        разметки слота в шаблоне. Пустые компоненты опускаются; если нет ни одного —
        только ФИО. Место рождения не выводим: данных нет (см. _collect_interested_persons)."""
        details = []
        if person['birthDate']:
            details.append(f"{person['birthDate']} года рождения")
        if person['address']:
            details.append(f"адрес регистрации: {person['address']}")
        return f"{person['name']} ({', '.join(details)})" if details else person['name']

    def _apply_extra_interested_persons(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Заинтересованных лиц больше, чем слотов [25.x] в шаблоне — дописываем
        оставшихся построчно, без новых маркеров (тот же приём, что для обязательств
        сверх слотов в replace_obligations_data).

        Вставляем текст сразу после блока последнего слота, пока его маркеры ещё не
        заменены на значения. Если слот размечен с деталями в скобках
        («[25.1] ([52.1] года рождения, … [54.1])») — дописываем после закрывающей
        скобки и в том же формате; если слот стоит голым («наследник [25.1] принял») —
        дописываем только ФИО сразу после маркера.
        """
        persons = self._collect_interested_persons(cleaned_data)
        if not persons:
            return

        # Реально размеченные слоты: [25.1]-[25.5]. Слоты идут подряд от 1.
        slots = sorted(
            int(m.group(1))
            for placeholder in self._collect_placeholders(doc)
            for m in [re.fullmatch(r"\[25\.(\d+)\]", placeholder)]
            if m
        )
        if not slots:
            return

        max_slot = max(slots)
        if len(persons) <= max_slot:
            return

        extra_suffix = ", " + ", ".join(
            self._format_interested_person(p) for p in persons[max_slot:]
        )
        names_only_suffix = ", " + ", ".join(p['name'] for p in persons[max_slot:])

        last_marker = f"[25.{max_slot}]"
        # Блок последнего слота с деталями в скобках: «[25.N] (… [54.N])»
        block_re = re.compile(
            re.escape(last_marker) + r"\s*\([^)]*\[54\." + str(max_slot) + r"\][^)]*\)"
        )

        def process(paragraphs):
            for paragraph in paragraphs:
                text = paragraph.text
                if last_marker not in text:
                    continue
                if block_re.search(text):
                    paragraph.text = block_re.sub(
                        lambda m: m.group(0) + extra_suffix, text, count=1
                    )
                else:
                    paragraph.text = text.replace(
                        last_marker, last_marker + names_only_suffix, 1
                    )

        process(doc.paragraphs)
        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    process(cell.paragraphs)

        logger.info(
            f"Дописано заинтересованных лиц сверх слотов ({max_slot}): {len(persons) - max_slot}"
        )

    def _cleanup_empty_person_components(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Вырезает компоненты заинтересованного лица, для которых нет данных, вместе
        с их подписью — иначе в тексте останется «( года рождения, уроженка , адрес…)».

        Место рождения ([53.x]) вычищается ВСЕГДА: поля нет ни у наследника, ни у
        третьего лица (решение Андрея — UI не трогаем). Дата рождения ([52.x]) — только
        когда пусто: у наследника её нет, у третьего лица есть.
        Работает по литеральным маркерам, до общей замены полей.
        """
        persons = self._collect_interested_persons(cleaned_data)

        for idx in range(1, self.MAX_INTERESTED_SLOTS + 1):
            person = persons[idx - 1] if idx <= len(persons) else None

            # Место рождения: данных нет никогда. «уроженка [53.1], » / «место рождения: [53.1], »
            self._replace_regex_in_doc(
                doc, r"(?:уроженк\w*|мест\w*\s+рождения)\s*:?\s*\[53\." + str(idx) + r"\]\s*,?\s*", ""
            )
            self._replace_regex_in_doc(doc, r"\[53\." + str(idx) + r"\]\s*,?\s*", "")

            if not person or not person['birthDate']:
                self._replace_regex_in_doc(
                    doc, r"\[52\." + str(idx) + r"\]\s*года\s+рождения\s*,?\s*", ""
                )
                self._replace_regex_in_doc(doc, r"\[52\." + str(idx) + r"\]\s*,?\s*", "")

            if not person or not person['address']:
                self._replace_regex_in_doc(
                    doc, r"адрес\w*\s+регистрации\s*:?\s*\[54\." + str(idx) + r"\]\s*,?\s*", ""
                )

        # Скобка, оставшаяся пустой после выноса всех компонентов: «Иванов И.И. ()»
        self._replace_regex_in_doc(doc, r"\s*\(\s*[,;:\s]*\)", "")
        # Подчистка пунктуации на стыке вырезанного
        self._replace_regex_in_doc(doc, r"\(\s*,\s*", "(")
        self._replace_regex_in_doc(doc, r",\s*\)", ")")
        self._replace_regex_in_doc(doc, r"\s+([,.)])", r"\1")
        self._replace_regex_in_doc(doc, r"\s{2,}", " ")

    _FNS_COMPONENT = (r"(?:недоимк\w*|пени|штраф\w*|основн\w+\s+долг\w*|процент\w*"
                      r"|комисси\w*|неустойк\w*)")
    # Требование без суммы: «в размере руб. – недоимка.» Предложение целиком лишнее.
    _CLAIM_WITHOUT_AMOUNT_RE = re.compile(
        r"[^.;]*?в\s+размере\s+руб\.\s*[–—-]\s*" + _FNS_COMPONENT + r"[^.;]*[.;]",
        re.IGNORECASE)

    def _drop_sentences_without_amount(self, doc: DocxDocument) -> None:
        """Предложение требования, в котором сумма пуста, в акт не идёт."""
        paragraphs = list(self._iter_all_paragraphs(doc))
        self._regex_sub_in_paragraphs(paragraphs, self._CLAIM_WITHOUT_AMOUNT_RE, lambda m: "")

    def _cleanup_empty_fns_components(self, doc: DocxDocument) -> None:
        """Убирает осиротевшие «, руб. – <компонент>» без суммы, оставшиеся когда
        компонент очереди ФНС (штрафы/пени/недоимка/осн.долг) пуст и его маркер
        ([26]/[27]/[34.x]/[13]) был удалён. Числа при этом не задеваются: паттерн
        требует запятую вплотную к «руб.» (у заполненных значений перед «руб.» — цифры)."""
        # «…, руб. – штрафы» / «…, руб. – пени» / «…, руб. – недоимка» / «…, руб. – основной долг»
        self._replace_regex_in_doc(
            doc,
            r",\s*руб\.\s*[–—-]\s*" + self._FNS_COMPONENT
            + r"(?:\s*\([^)]{0,30}очеред\w*\))?",
            "",
        )
        # Тот же компонент ПЕРВЫМ в перечислении: запятой перед ним нет, и
        # оставалось «из них: руб. – недоимка (вторая очередь), 831 руб. …».
        self._replace_regex_in_doc(
            doc,
            r"(из\s+(?:них|котор\w+)\s*:\s*)руб\.\s*[–—-]\s*" + self._FNS_COMPONENT
            + r"(?:\s*\([^)]{0,30}очеред\w*\))?\s*,?\s*",
            lambda m: m.group(1),
        )
        # Перечисление без единой суммы: «в размере 859 764,45 руб., из них:».
        self._replace_regex_in_doc(doc, r",\s*из\s+(?:них|котор\w+)\s*:\s*(?=[.;]|$)", "")
        # Компонент был единственным содержанием требования: убираем предложение,
        # иначе остаётся «включить в третью очередь … в размере руб. – недоимка».
        self._drop_sentences_without_amount(doc)
        # Подчистка пунктуации на стыке.
        self._replace_regex_in_doc(doc, r",\s*\.", ".")
        self._replace_regex_in_doc(doc, r"руб\.\.(?!\.)", "руб.")
        self._replace_regex_in_doc(doc, r"\s{2,}", " ")

    def _fill_fns_arrears(self, cleaned_data: Dict[str, Any]) -> None:
        """Недоимка очереди [34.x]: основной долг очереди, иначе подытог без пеней.

        Разбор недоимку отдельным полем не даёт, и в акте оставалось «в размере
        руб. – недоимка». Значение берётся только при сходящейся арифметике.
        """
        from value_readers import read_money

        for queue in (1, 2, 3):
            target = f"fnsQ{queue}Arrears"
            if str(cleaned_data.get(target) or "").strip():
                continue
            principal = str(cleaned_data.get(f"fnsQ{queue}LoanDebt") or "").strip()
            if principal:
                cleaned_data[target] = principal
                continue
            total = read_money(cleaned_data.get(f"fnsQ{queue}Total"))
            if total is None:
                continue
            for part in ("Forfeit", "Penalties", "LoanDuty"):
                value = read_money(cleaned_data.get(f"fnsQ{queue}{part}"))
                if value is not None:
                    total -= value
            if total > 0:
                cleaned_data[target] = self._format_amount_value(float(total))

    def _apply_fns_third_queue_total(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """У ФНС маркер [12] неоднозначен между шаблонами: в резолютивке ВКЛ он
        означает ПОДЫТОГ 3-й очереди («включить в третью очередь … в размере [12],
        из которых: [34.3] недоимка, [27] пени»), а в реструктуризации — ОБЩУЮ
        сумму долга. Здесь заполняем [12] подытогом 3-й очереди (fnsQ3Total) только
        в абзацах про третью очередь с оборотом «из которых». Остальные [12]
        (общая сумма) заполнит обычный маппинг totalDebt [12] позже. fnsQ3Total уже
        отформатирован как сумма в _prepare_replacement_data."""
        q3 = str(cleaned_data.get("fnsQ3Total") or "").strip()
        if not q3:
            return

        def process(paragraphs):
            for p in paragraphs:
                t = p.text
                if "[12]" in t and "треть" in t.lower() and "из котор" in t.lower():
                    p.text = t.replace("[12]", q3)

        process(doc.paragraphs)
        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    process(cell.paragraphs)

    def _apply_konkurs_srok(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Заполняет срок конкурсного производства («сроком до __.__.____»).

        В шаблонах «О введении конкурсное (ликвидируемый/отсутствующий)» на месте
        срока стоит литеральный прочерк без маркера. Дату берём из [99]
        (courtHearingDateTime99) — только дату, без времени (для срока время не нужно).
        Если даты нет — прочерк оставляем как есть (не портим шаблон).
        """
        raw = str(cleaned_data.get("courtHearingDateTime99") or "").strip()
        if not raw:
            return
        date_part = raw.split("T")[0] if "T" in raw else raw
        date_only = self._normalize_date_format(date_part)
        if not date_only or not re.match(r"^\d{2}\.\d{2}\.\d{4}$", date_only):
            return

        def _fill(match):
            return match.group(1) + date_only

        # «…конкурсное производство сроком до __.__.____» «…сроком до 31.07.2026»
        self._replace_regex_in_doc(
            doc,
            r"(конкурсн\w*\s+производств\w*\s+сроком\s+до\s+)_[_.]*_",
            _fill,
        )

    def _apply_ip_debtor_wording(self, doc: DocxDocument) -> None:
        """Заменяет "должник/должника/должнику" на "индивидуальный предприниматель"
        в соответствующем падеже (им./род./дат.), сохраняя регистр первой буквы."""
        replacements = [
            (r"\bдолжнику\b", "индивидуальному предпринимателю"),
            (r"\bдолжника\b", "индивидуального предпринимателя"),
            (r"\bдолжник\b", "индивидуальный предприниматель"),
        ]
        for pattern, phrase in replacements:
            def _sub(match, phrase=phrase):
                word = match.group(0)
                return phrase[:1].upper() + phrase[1:] if word[:1].isupper() else phrase
            self._replace_regex_in_doc(doc, pattern, _sub)

    def _apply_official_name_cases(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Склоняет ФИО судьи [415] и ведущего протокол [29] по контексту маркера.

        Шаблон диктует падеж словом перед маркером: «в составе судьи» — родительный,
        «Судья» в подписи — именительный, «секретарем» — творительный, «при
        секретаре» — предложный. Род судьи берём из полного ФИО справочника,
        у секретаря его неоткуда взять — идём по окончанию фамилии.
        """
        for field, full_field, marker in (
            ("judge", "judgeFullName", "415"),
            ("substituteJudge", "substituteJudgeFullName", "416"),
        ):
            judge = str(cleaned_data.get(field) or "").strip()
            if judge:
                род = gender_from_full_name(cleaned_data.get(full_field))
                self._replace_regex_in_doc(
                    doc, rf"(.{{0,80}})\[{marker}\]",
                    lambda m: m.group(1) + inflect_person_name(judge, judge_case(m.group(1)), род))

        author = str(cleaned_data.get("authorName") or "").strip()
        if author:
            self._replace_regex_in_doc(
                doc, r"(.{0,80})\[29\]",
                lambda m: m.group(1) + inflect_person_name(author, clerk_case(m.group(1))))

    def _apply_gender_agreement(self, doc: DocxDocument, cleaned_data: Dict[str, Any]) -> None:
        """Согласует «утвержден/утверждена» и «признан/признана» с родом лица.

        Род зашит в шаблон, а лицо бывает любым: у женщины-управляющего печаталось
        «Финансовым управляющим утвержден Рябинина Е.А.».
        """
        def _форма(основа: str, gender: str) -> str:
            return основа + "а" if gender == "femn" else основа

        род_управляющего = gender_of_person(cleaned_data.get("managerName"))
        if род_управляющего:
            self._replace_regex_in_doc(
                doc, r"(утвержд[её]н)(?:а)?(\s*\[8\])",
                lambda m: _форма(m.group(1), род_управляющего) + m.group(2))

        # Организация под это правило не подпадает: у неё «общество признано».
        имя_должника = str(cleaned_data.get("debtorName") or "")
        род_должника = None if is_org_name(имя_должника) else gender_of_person(имя_должника)
        if род_должника:
            self._replace_regex_in_doc(
                doc, r"(\[2(?:\.\d)?\][^.\[]{0,120}?)(признан)(?:а)?\b",
                lambda m: m.group(1) + _форма(m.group(2), род_должника))

    def _apply_secretary_wording(self, doc: DocxDocument, author_role: str) -> None:
        """Шаблоны по умолчанию по-разному называют роль ведущего протокол — где-то
        "помощником судьи [29]", где-то "секретарем"/"секретарём судьи [29]" (е/ё —
        встречаются оба написания). Приводим словоформу к роли, выбранной пользователем
        в интерфейсе; если роль не выбрана — оставляем текст шаблона как есть."""
        if author_role not in ("секретарь", "помощник"):
            return

        def _make_sub(phrase: str):
            def _sub(match) -> str:
                word = match.group(0)
                return phrase[:1].upper() + phrase[1:] if word[:1].isupper() else phrase
            return _sub

        if author_role == "секретарь":
            self._replace_regex_in_doc(doc, r"\bпомощником\b", _make_sub("секретарём"))
        else:
            self._replace_regex_in_doc(doc, r"\bсекретар[её]м\b", _make_sub("помощником"))

    # Пустой маркер в акте банкротства: временная метка, в конце обработки она
    # становится «******» на красном фоне (см. _highlight_empty_markers).
    EMPTY_MARK_SENTINEL = ""
    EMPTY_MARK_TEXT = "******"
    # Пустое место — красным, вставленный текст — зелёным. Ярко-зелёный
    # в OOXML называется «green»; иное значение Word считает повреждением.
    EMPTY_MARK_COLOR = "red"
    INSERTED_MARK_COLOR = "green"

    # Необязательные по смыслу маркеры: пустой уходит вместе с подписью.
    # Дата рождения [3] — только в своих подписях («[3] года рождения», «дата
    # рождения: [3]»); у ЮЛ [3] — это ОГРН, пустой помечается звёздочками.
    # Сумма залога [0007] и неустойка по нему [0071] вырезаются только как статья
    # перечня (см. _apply_empty_amounts_removal); в отдельной фразе они нужны.
    _REMOVABLE_MARKERS = frozenset(
        ["3.1", "5", "9", "11", "67", "68", "23", "24", "25", "85", "86", "87", "992",
         "13", "14", "15", "16", "17", "26", "27", "34.1", "34.2", "34.3", "35", "36", "37"]
        + [str(n) for n in range(100, 106)] + [str(n) for n in range(110, 116)]
    )
    # Слоты заинтересованных лиц: лишние слоты должны исчезать.
    _REMOVABLE_SLOT_RE = re.compile(r"^(?:25|52|53|54)\.\d+$")
    # Пары «одно из двух»: вырезаются, только если заполнен хотя бы один источник.
    # Пусты оба — сведения нужны, маркеры помечаются звёздочками.
    _EITHER_OR_MARKERS = (
        (("9", "11", "67", "68"), ("messageNumber", "efirsbPublicationDate", "kommersantNumber", "kommersantDate")),
        (("23", "24"), ("applicationReceiptDate23", "courtSubmissionDate24")),
    )

    def _is_removable_marker(self, placeholder: str, cleaned_data: Optional[Dict[str, Any]] = None) -> bool:
        number = placeholder.strip("[]")
        for markers, fields in self._EITHER_OR_MARKERS:
            if number in markers and cleaned_data is not None:
                return any(str(cleaned_data.get(f) or "").strip() for f in fields)
        return number in self._REMOVABLE_MARKERS or bool(self._REMOVABLE_SLOT_RE.match(number))

    def _remove_birth_date_contexts(self, doc: DocxDocument) -> None:
        """Пустая дата рождения уходит вместе с подписью и запятой после неё."""
        paragraphs = list(self._iter_all_paragraphs(doc))
        for pattern in (r"\[3\]\s*года\s+рождения\s*,?\s*",
                        r"дата\s+рожд(?:ения|\.)\s*:?\s*\[3\]\s*,?\s*"):
            self._regex_sub_in_paragraphs(paragraphs, re.compile(pattern, re.IGNORECASE), lambda m: "")

    def _tidy_after_empty_markers(self, doc: DocxDocument) -> None:
        """Пунктуация на месте вырезанных реквизитов: «, ,», «( ,», «, )», «()»."""
        paragraphs = list(self._iter_all_paragraphs(doc))
        mark = re.escape(self.EMPTY_MARK_SENTINEL)
        rules = (
            # «судьи Ерёмина Ф.Ф..,» — точка шаблона после инициалов.
            (r"(\b[А-ЯЁ]\.\s?[А-ЯЁ]\.)\.", r"\1"),
            # «[29].,» в шаблоне: после звёздочек точка лишняя.
            (rf"({mark})\.(?=\s*,)", r"\1"),
            (r",\s*,", ","),
            # Пустой слот договора: «№ 1 от 01.01.2025, № от (далее …)».
            (r",?\s*№\s*от(?=\s*[(,.;]|$)", ""),
            # Номер есть, даты нет: «ЕФРСБ № 77216893856 от .».
            (r"(№\s*\S+)\s+от\s*(?=[.,;)])", r"\1"),
            # Дата есть, номера нет: «ЕФРСБ № от 02.12.2025».
            (rf"№\s*(?=от\s+\d)", rf"№ {mark} "),
            # Номер в конце фразы без значения: «… 20.11.2024 № .».
            (rf"№\s*(?=[.;]|$)", rf"№ {mark}"),
            # Перечень договоров пуст целиком: юрист должен это увидеть.
            (r"(заключил\w*\s*:)\s*(?=[.;])", rf"\1 {mark}"),
            # «ИНН 6165231794,адрес:» — запятая без пробела приходит из заявления.
            (r"(\d),(?=[А-Яа-яЁё])", r"\1, "),
            (r"руб\.\.(?!\.)", "руб."),
            (r"\(\s*,\s*", "("),
            (r"\s*,\s*\)", ")"),
            (r"\s*\(\s*\)", ""),
            (r"[ \t]{2,}", " "),
        )
        for pattern, repl in rules:
            self._regex_sub_in_paragraphs(paragraphs, re.compile(pattern), lambda m, r=repl: m.expand(r))

    def _highlight_empty_markers(self, doc: DocxDocument) -> None:
        count = self._highlight_sentinel(doc, self.EMPTY_MARK_SENTINEL, self.EMPTY_MARK_TEXT, self.EMPTY_MARK_COLOR)
        if count:
            logger.info(f"Пустых маркеров помечено звёздочками: {count}")

    def _remove_empty_placeholders(self, doc: DocxDocument, cleaned_data: Dict[str, Any], field_mapping: Dict[str, str], doc_type: Optional[str] = None):
        """
        Удаляет из документа все маркеры, для которых нет значений в данных.
        Также удаляет контекст вокруг маркеров (например, "Дело№ [1]" удаляется полностью).

        Args:
            doc: Документ для обработки
            cleaned_data: Данные с заполненными полями
            field_mapping: Маппинг полей на номера маркеров
        """
        logger.info(" Удаляем пустые маркеры из документа")

        all_placeholders = self._collect_placeholders(doc)

        # Ипотека: незаполненный маркер уносит всю фразу, а опустевший абзац
        # удаляется целиком (требование от 30.07.2026). Банкротные акты идут
        # прежним путём — их вывод зафиксирован golden-эталонами.
        is_mortgage = (cleaned_data.get("sourceDocumentType") or "").lower() == "mortgage_claim"
        # Извещение — сплошной обязательный boilerplate; вырезать предложение/абзац
        # вокруг пустого маркера (напр. [1302], у которого нет источника данных)
        # нельзя: пропадает шапка суда и половина текста. Для него — мягкое
        # удаление только самого маркера, вёрстка и текст сохраняются как в шаблоне.
        if is_mortgage and doc_type == "mortgage_notice":
            # Извещение — сплошной обязательный текст, и молча удалённый маркер
            # оставлял дыру («на решение суда от . по делу №»).
            def drop_placeholder(document, ph):
                self._replace_placeholder_in_doc(document, ph, self.EMPTY_MARK_SENTINEL)
        elif is_mortgage:
            drop_placeholder = self._remove_placeholder_phrase
        else:
            # Банкротство: необязательные по смыслу маркеры уходят с подписью,
            # остальные пустые помечаются звёздочками — юрист допишет руками.
            def drop_placeholder(document, ph):
                if ph == "[3]":
                    self._remove_birth_date_contexts(document)
                    if ph not in self._collect_placeholders(document):
                        return
                if self._is_removable_marker(ph, cleaned_data):
                    self._remove_placeholder_with_context(document, ph)
                else:
                    self._replace_placeholder_in_doc(document, ph, self.EMPTY_MARK_SENTINEL)

        # Создаем обратный маппинг: номер маркера -> список полей
        marker_to_fields = {}
        for field_name, marker_number in field_mapping.items():
            marker = f"[{marker_number}]"
            if marker not in marker_to_fields:
                marker_to_fields[marker] = []
            marker_to_fields[marker].append(field_name)

        
        obligations = cleaned_data.get('obligations', [])
        obligations_count = len(obligations) if isinstance(obligations, list) else 0
        marker_992_filled = obligations_count > 5

        special_markers = {
            "[DATE]": cleaned_data.get("date"),
            "[415]": cleaned_data.get("judge"),
            "[66]": cleaned_data.get("date"),  # [66] — дата определения о принятии заявления к производству (то же поле "дата")
            "[992]": marker_992_filled,  # Заполнен только если обязательств > 5
            # [86] и [87] обрабатываются через обычный field_mapping, не нужны в special_markers
        }

        # Специальная логика для госпошлин [16] и [17]:
        # заранее определяем, для каких маркеров реально есть суммы.
        has_state_duty_16 = bool(
            str(cleaned_data.get("stateDuty16") or cleaned_data.get("stateDuty") or "").strip()
        )
        has_state_duty_17 = bool(str(cleaned_data.get("loanStateDuty17") or "").strip())

        removed_count = 0
       
        def _placeholder_order(ph: str):
            m = re.match(r'\[(\d+(?:\.\d+)*)\]', ph)
            if m:
                return (0, [int(p) for p in m.group(1).split('.')], ph)
            return (1, [], ph)

        for placeholder in sorted(all_placeholders, key=_placeholder_order):
            # Маркеры обязательств (100-129) не пропускаем: если они остались после replace_obligations_data,
            # значит данные не подтянулись — удаляем маркер вместе с контекстом (фраза «кредитный договор от [100] № …» и т.п.)
            match = re.match(r'\[(\d+)\]', placeholder)
            # if match: number = int(match.group(1)); if 100 <= number < 130: continue  — убрано по требованию

            # Госпошлины [16] и [17] обрабатываем отдельно после цикла,
            # чтобы избежать ситуации, когда из-за неоднозначностей удаляются обе строки.
            if placeholder in ("[16]", "[17]"):
                continue

            if placeholder in special_markers:
                marker_value = special_markers[placeholder]
                if not marker_value:
                    # Удаляем пустой специальный маркер с контекстом
                    drop_placeholder(doc, placeholder)
                    removed_count += 1
                    logger.info(f" Удален пустой специальный маркер с контекстом: {placeholder}")
                # Если значение есть, маркер уже был заменен в предыдущих шагах, пропускаем
                continue

            if placeholder in marker_to_fields:
                has_value = False
                for field_name in marker_to_fields[placeholder]:
                    value = cleaned_data.get(field_name)
                    if value and str(value).strip() and str(value).strip().lower() not in ['не указано', 'не указана', 'none', 'null', '']:
                        has_value = True
                        break

                if not has_value:
                    # Удаляем пустой маркер с контекстом
                    drop_placeholder(doc, placeholder)
                    removed_count += 1
                    logger.info(f" Удален пустой маркер с контекстом: {placeholder} (поля: {', '.join(marker_to_fields[placeholder])})")
            else:
                # Маркер не найден в маппинге - возможно, это неизвестный маркер
                marker_num = placeholder.strip('[]')
                has_value_in_data = False
                for field_name, field_value in cleaned_data.items():
                    if field_value and str(field_value).strip() and str(field_value).strip().lower() not in ['не указано', 'не указана', 'none', 'null', '']:
                        if field_mapping.get(field_name) == marker_num:
                            has_value_in_data = True
                            break

                if not has_value_in_data:
                    # Удаляем его с контекстом, чтобы не было видно в финальном документе
                    drop_placeholder(doc, placeholder)
                    removed_count += 1
                    logger.info(f" Удален неизвестный маркер с контекстом: {placeholder}")

        # После общей очистки отдельно обрабатываем госпошлины:
        # - если для [16] нет суммы — удаляем только её строку
        # - если для [17] нет суммы — удаляем только её строку
        if not has_state_duty_16:
            drop_placeholder(doc, "[16]")
        if not has_state_duty_17:
            drop_placeholder(doc, "[17]")

        if removed_count > 0:
            logger.info(f"Удалено {removed_count} пустых маркеров из документа")
        else:
            logger.info("ℹПустых маркеров не найдено")

    def replace_contextual_fields(self, doc: DocxDocument, data: Dict[str, Any]):
        """
        Заменяет поля без нумерации по контексту

        Args:
            doc: Документ
            data: Данные для замены
        """
        logger.info("Заменяем поля без нумерации по контексту")

        manager_fields = {
            'managerBirthDate': 'финансовый управляющий',
            'managerAddress': 'финансовый управляющий',
            'managerInn': 'финансовый управляющий',
        }

        third_party_fields = {
            'thirdPartyName': 'поручитель',
            'thirdPartyBirthDate': 'поручитель',
            'thirdPartyAddress': 'поручитель',
            'thirdPartyInn': 'поручитель',
            'thirdPartySnils': 'поручитель'
        }

        # Текущий номер дела и номер обособленного спора (для устранения дублирования)
        case_number = str(data.get("caseNumber", "") or "")
        separate_dispute_number = str(data.get("separateDisputeNumber22", "") or "").strip()

        for paragraph in doc.paragraphs:
            text = paragraph.text

            if case_number and separate_dispute_number:
                pattern_case_sep = rf"({re.escape(case_number)})\s+{re.escape(separate_dispute_number)}\b"
                if re.search(pattern_case_sep, text):
                    new_text = re.sub(pattern_case_sep, r"\1", text)
                    if new_text != text:
                        paragraph.text = new_text
                        text = new_text
                        logger.info(
                            " Удалено дублирование номера обособленного спора рядом с номером дела"
                        )

            # Публикации заполняются только в местах маркеров, без повторной
            # контекстной замены уже готовых номеров и дат.
            # [67] и [68] подставляются только через маркеры в шаблоне (замена в основном цикле).
            # Контекстную подстановку в абзацы с «Коммерсант» не делаем — дата и номер только в местах [68] и [67].

            for field_key, context in manager_fields.items():
                field_value = data.get(field_key, '')
                if field_value and context in text.lower():
                    if field_key == 'managerBirthDate':
                        pattern = r'(\d{1,2}[.,]\d{1,2}[.,]\d{4})[^,]*?финансовый\s+управляющий'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'{field_value} финансовый управляющий', text)
                            logger.info(f"Заменена дата рождения финансового управляющего: {field_value}")
                    elif field_key == 'managerAddress':
                        pattern = r'финансовый\s+управляющий[^,]*?адрес[:\s]+([^,\n]+)'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'финансовый управляющий адрес: {field_value}', text)
                            logger.info(f"Заменен адрес финансового управляющего: {field_value}")
                    elif field_key == 'managerInn':
                        pattern = r'финансовый\s+управляющий[^,]*?ИНН[:\s]*([0-9]{10,12})'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'финансовый управляющий ИНН: {field_value}', text)
                            logger.info(f"Заменен ИНН финансового управляющего: {field_value}")

            for field_key, context in third_party_fields.items():
                field_value = data.get(field_key, '')
                if field_value and context in text.lower():
                    if field_key == 'thirdPartyName':
                        pattern = r'поручитель[:\s]+([А-ЯЁ][а-яё\s]+)'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'поручитель: {field_value}', text)
                            logger.info(f"Заменено ФИО поручителя: {field_value}")
                    elif field_key == 'thirdPartyBirthDate':
                        pattern = r'поручитель[^,]*?(\d{1,2}[.,]\d{1,2}[.,]\d{4})'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'поручитель {field_value}', text)
                            logger.info(f"Заменена дата рождения поручителя: {field_value}")
                    elif field_key == 'thirdPartyAddress':
                        pattern = r'поручитель[^,]*?адрес[:\s]+([^,\n]+)'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'поручитель адрес: {field_value}', text)
                            logger.info(f"Заменен адрес поручителя: {field_value}")
                    elif field_key == 'thirdPartyInn':
                        pattern = r'поручитель[^,]*?ИНН[:\s]*([0-9]{10,12})'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'поручитель ИНН: {field_value}', text)
                            logger.info(f"Заменен ИНН поручителя: {field_value}")
                    elif field_key == 'thirdPartySnils':
                        pattern = r'поручитель[^,]*?СНИЛС[:\s]*([0-9-]{11,14})'
                        if re.search(pattern, text):
                            paragraph.text = re.sub(pattern, f'поручитель СНИЛС: {field_value}', text)
                            logger.info(f"Заменен СНИЛС поручителя: {field_value}")

    def _resolve_standard_templates(self, data: Dict[str, Any], normalized_template: str, source_document_type: str, source_document_type_for_routing: str, is_kfh: bool):
        """Стандартный комплект по типу документа и признакам дела."""
        initiation = self._initiation_default_templates(
            data, normalized_template or source_document_type_for_routing,
        )
        if initiation is not None:
            return initiation
        rtk = self._rtk_default_templates(data, normalized_template, source_document_type)
        if rtk is not None:
            return rtk
        # Стандартная логика (для обратной совместимости и для явного выбора template_type)
        if normalized_template in {"observation_single", "observation_multiple"}:
            normalized_template = "observation"

        # ПРИОРИТЕТ: Проверяем на процедуру "умерший" в первую очередь
        if normalized_template == "deceased" or source_document_type == "deceased" or (data.get('procedureType') or '').lower() == "deceased" or any(keyword in (data.get('procedureTypeRaw') or '').lower() for keyword in ["умер", "умерший", "смерть", "смерти"]):
            templates = self._get_templates_for_procedure("deceased")
            procedure_type = "deceased"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для процедуры: умерший")
        elif normalized_template == "physical_restructuring_collateral" or source_document_type_for_routing == "physical_restructuring_collateral":
            templates = self._get_physical_restructuring_collateral_templates()
            procedure_type = "physical_restructuring_collateral"
            logger.info(
                f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для заявления ФЛ с залогом в реструктуризации"
            )
        elif normalized_template == "physical_realization_collateral" or source_document_type_for_routing == "physical_realization_collateral":
            templates = self._get_physical_collateral_templates()
            procedure_type = "physical_realization_collateral"
            logger.info(
                f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для заявления ФЛ с залогом в реализации"
            )
        elif normalized_template in ["kfh_observation", "kfh_observation_collateral"] or \
             (is_kfh and (normalized_template in ["observation", "observation_single", "observation_multiple"] or
                          source_document_type_for_routing == "observation_collateral" or
                          source_document_type_for_routing in ["ip_enforcement_statement", "ip_enforcement_statement_collateral",
                                                   "ip_enforcement_realization", "ip_enforcement_realization_collateral",
                                                   "ip_enforcement_restructuring", "ip_enforcement_restructuring_collateral"])):
            # ПРИОРИТЕТ: КФХ шаблоны должны обрабатываться ПЕРЕД ИП шаблонами
            # ПРИОРИТЕТ: выбранный шаблон имеет приоритет над данными документа
            if normalized_template == "kfh_observation_collateral":
                # Пользователь явно выбрал шаблон с залогом
                has_collateral = True
            elif normalized_template == "kfh_observation":
                # Пользователь явно выбрал шаблон без залога
                has_collateral = False
            elif source_document_type_for_routing == "observation_collateral":
                # Тип документа указывает на залог
                has_collateral = True
            else:
                # Определяем по данным документа только если шаблон не был явно выбран
                has_collateral = (
                    bool(data.get("ipCollateralContractNumber")) or
                    bool(data.get("mortgageCollateralDescription1221"))
                )
            templates = self._get_kfh_observation_templates(has_collateral=has_collateral)
            procedure_type = "kfh_observation_collateral" if has_collateral else "kfh_observation"
            logger.info(
                f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для КФХ "
                f"({'наблюдение с залогом' if has_collateral else 'наблюдение, без залога'})"
            )
        elif normalized_template == "ip_collection_collateral" or source_document_type_for_routing == "ip_collection_collateral":
            templates = self._get_ip_collection_collateral_templates()
            procedure_type = "ip_collection_collateral"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ИП с залогом")
        elif normalized_template == "ip_collection_collateral_auto" or source_document_type_for_routing == "ip_collection_collateral_auto":
            # [1221] — описание авто
            templates = self._get_ip_collection_collateral_auto_templates()
            procedure_type = "ip_collection_collateral_auto"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ИП залог авто")
        elif normalized_template == "legal_collection" or source_document_type_for_routing == "legal_collection":
            templates = self._get_legal_collection_templates()
            procedure_type = "legal_collection"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ЮЛ")
        elif normalized_template == "legal_collection_collateral" or source_document_type_for_routing == "legal_collection_collateral":
            templates = self._get_legal_collection_collateral_templates()
            procedure_type = "legal_collection_collateral"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ЮЛ с залогом")
        elif normalized_template == "legal_collection_collateral_auto" or source_document_type_for_routing == "legal_collection_collateral_auto":
            # [1221] — описание авто
            templates = self._get_legal_collection_collateral_auto_templates()
            procedure_type = "legal_collection_collateral_auto"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ЮЛ залог авто")
        elif normalized_template == "ip_collection" or source_document_type_for_routing == "ip_collection":
            templates = self._get_ip_collection_templates()
            procedure_type = "ip_collection"
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для искового заявления о взыскании с ИП")
        elif normalized_template in ["ip_enforcement", "ip_enforcement_realization", "ip_enforcement_realization_collateral",
                                     "ip_enforcement_restructuring", "ip_enforcement_restructuring_collateral"] or \
             source_document_type_for_routing in ["ip_enforcement_statement", "ip_enforcement_statement_collateral",
                                     "ip_enforcement_realization", "ip_enforcement_realization_collateral",
                                     "ip_enforcement_restructuring", "ip_enforcement_restructuring_collateral"]:
            if (
                normalized_template.endswith("_collateral")
                or source_document_type_for_routing in ["ip_enforcement_statement_collateral", "ip_enforcement_realization_collateral",
                                                        "ip_enforcement_restructuring_collateral"]
            ):
                has_collateral_flag = True
            else:
                has_collateral_flag = str(data.get("ipHasCollateral", "")).strip().lower() in {"true", "1", "yes", "да"}

            if "restructuring" in source_document_type_for_routing or normalized_template == "ip_enforcement_restructuring":
                ip_procedure_type = "restructuring"
            else:
                ip_procedure_type = "realization"

            templates = self._get_ip_enforcement_templates(has_collateral_flag, ip_procedure_type)
            procedure_type = source_document_type_for_routing or normalized_template or "ip_enforcement"
            logger.info(
                f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для заявления ИП "
                f"({ip_procedure_type}, залог: {'есть' if has_collateral_flag else 'нет'})"
            )
        elif normalized_template == "initiation_physical" or source_document_type_for_routing == "initiation_physical":
            templates = self._get_initiation_physical_templates()
            procedure_type = "initiation_physical"
            data["_skip_obligation_blocks"] = True
            logger.info(" НАЧИНАЕМ ГЕНЕРАЦИЮ 3 ДОКУМЕНТОВ для инициирования банкротства физического лица")
        elif normalized_template == "initiation_legal" or source_document_type_for_routing == "initiation_legal":
            templates = self._get_initiation_legal_templates()
            procedure_type = "initiation_legal"
            logger.info(" НАЧИНАЕМ ГЕНЕРАЦИЮ 2 ДОКУМЕНТОВ для инициирования банкротства юридического лица")
        elif normalized_template == "initiation_legal_competition_absent":
            templates = self._get_initiation_legal_templates(contest_type="absent")
            procedure_type = "initiation_legal_competition_absent"
            logger.info(" НАЧИНАЕМ ГЕНЕРАЦИЮ 2 ДОКУМЕНТОВ для инициирования ЮЛ (конкурсное, отсутствующий должник)")
        elif normalized_template == "initiation_legal_competition_liquidation":
            templates = self._get_initiation_legal_templates(contest_type="liquidation")
            procedure_type = "initiation_legal_competition_liquidation"
            logger.info(" НАЧИНАЕМ ГЕНЕРАЦИЮ 2 ДОКУМЕНТОВ для инициирования ЮЛ (конкурсное, ликвидируемый должник)")
        elif normalized_template == "mortgage" or source_document_type_for_routing == "mortgage_claim":
            templates = self._get_mortgage_templates(data)
            procedure_type = "mortgage"
            data["_skip_obligation_blocks"] = True
            logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для ипотечного иска")
        elif normalized_template == "observation_collateral" or source_document_type_for_routing == "observation_collateral":
            if is_kfh:
                templates = self._get_kfh_observation_templates(has_collateral=True)
                procedure_type = "kfh_observation_collateral"
                logger.info(
                    f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для КФХ (наблюдение с залогом)"
                )
            else:
                templates = self._get_templates_for_procedure("observation_collateral")
                procedure_type = "observation_collateral"
                logger.info(
                    f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для наблюдения с залогом"
                )
        elif normalized_template == "competition_collateral" or source_document_type_for_routing == "competition_collateral":
            templates = self._get_templates_for_procedure("competition_collateral")
            procedure_type = "competition_collateral"
            logger.info(
                f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для конкурсного производства с залогом"
            )
        else:
            procedure_type = (data.get('procedureType') or '').lower()
            entity_type = str(data.get("entityType") or "").lower()
            raw = (data.get('procedureTypeRaw') or '').lower()

            # ПРИОРИТЕТ: Проверяем на процедуру "умерший" в первую очередь
            if procedure_type == "deceased" or any(keyword in raw for keyword in ["умер", "умерший", "смерть", "смерти"]):
                procedure_type = 'deceased'
                templates = self._get_templates_for_procedure("deceased")
                logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для процедуры: умерший")
            else:
                if entity_type in {"legal", "юридическое лицо", "юрлицо"} or is_kfh:
                    # Для КФХ процедуры такие же, как у юрлица (наблюдение),
                    # но сам должник остаётся физлицом.
                    procedure_type = "observation"

                if procedure_type not in {"restructuring", "realization", "observation"}:
                    # Пытаемся определить по необработанному тексту, если доступен
                    if 'реструктур' in raw:
                        procedure_type = 'restructuring'
                    elif 'реализац' in raw:
                        procedure_type = 'realization'
                    elif 'наблюден' in raw or entity_type in {"legal", "юридическое лицо", "юрлицо"} or is_kfh:
                        procedure_type = 'observation'
                    else:
                        procedure_type = 'realization' if entity_type not in {"legal", "юридическое лицо", "юрлицо"} else 'observation'

                if is_kfh and procedure_type == "observation":
                    templates = self._get_kfh_observation_templates(has_collateral=False)
                    logger.info(
                        f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для КФХ (наблюдение, без залога)"
                    )
                    procedure_type = "kfh_observation"
                else:
                    templates = self._get_templates_for_procedure(procedure_type)
                    logger.info(f" НАЧИНАЕМ ГЕНЕРАЦИЮ {len(templates)} ДОКУМЕНТОВ для процедуры: {procedure_type}")
        return templates, procedure_type

    def generate(self, template_type: str, data: Dict[str, Any]) -> Dict[str, Any]:
        """
        Генерирует комплект документов (реализация или реструктуризация) на основе извлеченных данных.

        Args:
            template_type: Тип шаблона (для совместимости с API)
            data: Извлеченные данные

        Returns:
            Словарь с результатом генерации
        """
        try:
            from judge_substitution import substitution_error
            substitution_problem = substitution_error(data)
            if substitution_problem:
                return {"success": False, "error": substitution_problem}

            # Проверяем, есть ли выбранные пользователем акты (могут быть в data или в data.fields)
            fields = data.get("fields") or {}
            source = data.get("sourceDocumentType") or fields.get("sourceDocumentType")
            if (source == "mortgage_claim" or str(template_type or "").lower() == "mortgage"
                    or fields.get("documentCategory") == "mortgage"):
                from mortgage_choices import mortgage_choices_error
                choice_error = mortgage_choices_error(data)
                if choice_error:
                    return {"success": False, "error": choice_error}

            # Несколько должников: при 2+ авторитетно пересобираем плоские поля и падежи
            # из массива debtors (учёт правок пользователя в форме). Склейка через запятую,
            # шаблоны не меняем. Одиночный должник — поведение прежнее.
            debtors_in = data.get("debtors") or fields.get("debtors") or []
            valid_debtors = [d for d in debtors_in if isinstance(d, dict) and (d.get("name") or "").strip()]
            if len(valid_debtors) >= 2:
                try:
                    combined = DocumentAnalyzer()._combine_debtors(valid_debtors)
                    fields.update(combined)
                    data["fields"] = fields
                    for k, v in combined.items():
                        data[k] = v
                    logger.info(f"Склеено {len(valid_debtors)} должников: {combined.get('applicantName')}")
                except Exception as exc:
                    logger.warning(f"Не удалось склеить должников при генерации: {exc}")
            elif len(valid_debtors) == 1:
                # Ипотека, один ответчик: плоский `inn` (маркер [4]) на грязном входе
                # мог перехватить ИНН третьего лица (Росреестр в ДДУ). Берём ИНН из
                # разобранной записи должника — он привязан к самому ответчику.
                own_inn = (valid_debtors[0].get("inn") or "").strip()
                if own_inn and own_inn != (data.get("inn") or fields.get("inn") or "").strip():
                    data["inn"] = own_inn
                    fields["inn"] = own_inn
                    data["fields"] = fields
                    logger.info(f"Ипотека: ИНН [4] взят из записи должника: {own_inn}")
                # Дата рождения [3] из записи должника — иначе пустой [3] в военной
                # строке взыскания уносит контекстом соседний [1377] (нет запятых).
                own_bd = (valid_debtors[0].get("birthDate") or "").strip()
                if own_bd and not (data.get("birthDate") or fields.get("birthDate")):
                    data["birthDate"] = own_bd
                    fields["birthDate"] = own_bd
                    data["fields"] = fields

            # Ипотека: разворачиваем ПЕРВЫЙ предмет залога в плоские поля под маркеры
            # предмета ([1226]-[1234]). Массив mortgageProperties строит анализатор;
            # value/startingPrice/appraisal уже покрыты базой ([1224]/[1225]/[1223]).
            mprops = data.get("mortgageProperties") or fields.get("mortgageProperties") or []
            if isinstance(mprops, list) and mprops and isinstance(mprops[0], dict):
                p0 = mprops[0]
                # Площадь [1233]: сперва готовое поле объекта (его заполняет
                # анализатор и правит юрист на форме), и только если пусто —
                # выковыриваем из описания. Раньше поле игнорировалось, и при
                # заполненном area маркер оставался пустым, унося за собой
                # «общей площадью …» из резолютивки.
                area = str(p0.get("area") or "").strip()
                if not area:
                    _am = re.search(r"площад[ьи][^\d]{0,12}([\d]+[.,]?\d*\s*(?:кв\.?\s*м|м2|м²|\+/-\s*\d+\s*кв))",
                                    str(p0.get("description") or ""), re.IGNORECASE)
                    if _am:
                        area = _am.group(1).strip()
                prop_flat = {
                    "mortgageCadastralNumber1226": p0.get("cadastralNumber"),
                    "mortgagePropertyAddress1227": p0.get("address"),
                    "mortgageNpcStrategy1228": p0.get("npcStrategy"),
                    "mortgageEgrnRecord1229": p0.get("egrnRecord"),
                    "mortgageEgrnRecordDate1230": p0.get("egrnRecordDate"),
                    "mortgageDduContract1231": p0.get("dduContract"),
                    "mortgageDduDate1232": p0.get("dduDate"),
                    "mortgagePropertyArea1233": area,
                    "mortgageSaleMethod1234": "путем продажи с публичных торгов",
                }
                for k, v in prop_flat.items():
                    if v and not (data.get(k) or fields.get(k)):
                        data[k] = v
                        fields[k] = v
                data["fields"] = fields

            # Ипотека: поименные СЛОТЫ ответчиков [1400.x]-[1409.x] для шапок
            # (извещение/повестка) — до 5 ответчиков. Падежи склоняем гендер-aware.
            for i, deb in enumerate(valid_debtors[:5], start=1):
                nm = (deb.get("name") or "").strip()
                if not nm:
                    continue
                slot = {
                    f"mortgageRespNom1400_{i}": self._capitalize_full_name(nm),
                    f"mortgageRespGen1401_{i}": self._decline_person_name(nm, "gent"),
                    f"mortgageRespDat1402_{i}": self._decline_person_name(nm, "datv"),
                    f"mortgageRespIns1409_{i}": self._decline_person_name(nm, "ablt"),
                    f"mortgageRespAddr1403_{i}": deb.get("address"),
                    f"mortgageRespInn1404_{i}": deb.get("inn"),
                    f"mortgageRespBirth1405_{i}": deb.get("birthDate"),
                    f"mortgageRespBirthPlace1406_{i}": deb.get("birthPlace") or deb.get("birthplace"),
                    f"mortgageRespPassSer1407_{i}": deb.get("passportSeries"),
                    f"mortgageRespPassNum1408_{i}": deb.get("passportNumber"),
                }
                for k, v in slot.items():
                    if v:
                        data[k] = v
                        fields[k] = v
            data["fields"] = fields

            # [1381] взыскатель ЦЖЗ — ФГКУ «Росвоенипотека» из третьих лиц.
            if not (data.get("cjzClaimant1381") or fields.get("cjzClaimant1381")):
                for tp in (data.get("thirdParties") or fields.get("thirdParties") or []):
                    nm = (tp.get("name") or "") if isinstance(tp, dict) else ""
                    if re.search(r"накопительно-ипотечн|росвоенипотек", nm, re.IGNORECASE):
                        data["cjzClaimant1381"] = nm
                        fields["cjzClaimant1381"] = nm
                        data["fields"] = fields
                        break
            selected_acts_ids = data.get("selectedActsIds") or fields.get("selectedActsIds")
            selected_acts_data_str = data.get("selectedActsData") or fields.get("selectedActsData")
            selected_entity_type = data.get("selectedEntityType") or fields.get("selectedEntityType")
            selected_collateral_option = data.get("selectedCollateralOption") or fields.get("selectedCollateralOption")
            if selected_entity_type == "kfh":
                data["isKfh"] = True
                fields["isKfh"] = True

            normalized_template = (template_type or "").lower()
            source_document_type = (data.get("sourceDocumentType") or fields.get("sourceDocumentType") or "").lower()
            is_kfh = bool(data.get("isKfh") or fields.get("isKfh"))
            explicit_template_selected = bool(normalized_template)
            source_document_type_for_routing = source_document_type if not explicit_template_selected else ""

            # ВАЖНО: выбор актов в интерфейсе — АВТОРИТЕТНЫЙ источник, он приоритетнее
            # template_type. template_type приходит из pickTemplate() на фронте, который
            # подбирает шаблон АВТОМАТИЧЕСКИ и никогда не бывает пустым (фолбэк
            # 'rtk_single_obligation'), поэтому раньше условие `and not normalized_template`
            # всегда было ложным и выбор пользователя не использовался никогда —
            # вместо выбранных актов генерировался стандартный комплект.
            #
            # template_type остаётся в силе только когда пользователь не выбрал ни одного акта.
            can_use_selected_acts = bool(selected_acts_ids)
            unresolved_act_ids: List[str] = []

            # Если пользователь выбрал акты в интерфейсе (старый режим "выбор актов"),
            # и при этом нет явного template_type — используем их.
            if can_use_selected_acts:
                logger.info(f" Используем выбранные пользователем акты: {selected_acts_ids}")
                logger.info(f" Тип лица: {selected_entity_type}, Залог: {selected_collateral_option}")

                # Извлекаем дополнительные поля из selectedActsData (JSON строка)
                if selected_acts_data_str:
                    try:
                        import json
                        selected_acts_list = json.loads(selected_acts_data_str)
                        requested_ids = {item.strip() for item in selected_acts_ids.split(",")}
                        for act in selected_acts_list:
                            act_id = act.get("id")
                            if act_id not in requested_ids or act.get("selected") is False:
                                continue
                            additional_fields = act.get("additionalFields", {})
                            rtk_variant = act.get("rtkVariant")

                            if act_id == "final_rtk_inclusion" and rtk_variant:
                                data["final_rtk_inclusion_variant"] = rtk_variant
                                logger.info(f" Вариант для final_rtk_inclusion: {rtk_variant}")

                            if additional_fields:
                                reason = additional_fields.get("reason", "")
                                for_parties = additional_fields.get("forParties", "")
                                court_requests = additional_fields.get("courtRequests", "")
                                if act_id == "acceptance_no_motion_other":
                                    data["acceptance_no_motion_other_reason"] = reason
                                    data["acceptance_no_motion_other_forParties"] = for_parties
                                elif act_id in ("intermediate_return_general",
                                                "intermediate_return_no_duty"):
                                    data["intermediate_return_reason"] = reason
                                    data["intermediate_return_forParties"] = for_parties
                                elif act_id in ("intermediate_postponement",
                                                "intermediate_postponement_third_party"):
                                    data[f"{act_id}_reason"] = reason
                                    data[f"{act_id}_forParties"] = for_parties
                                    data[f"{act_id}_courtRequests"] = court_requests
                                    logger.info(f" Дополнительные поля для {act_id}: reason={reason[:50]}..., forParties={for_parties[:50]}..., courtRequests={court_requests[:50]}...")
                                elif act_id == "acceptance_definition":
                                    data["acceptance_definition_courtRequests"] = court_requests
                                    logger.info(f" Дополнительные поля для {act_id}: courtRequests={court_requests[:50]}...")
                                elif act_id == "acceptance_after_no_motion":
                                    data["acceptance_after_no_motion_courtRequests"] = court_requests
                                    logger.info(f" Дополнительные поля для {act_id}: courtRequests={court_requests[:50]}...")
                                else:
                                    logger.info(f" Дополнительные поля для {act_id}: reason={reason[:50]}..., forParties={for_parties[:50]}...")
                    except Exception as e:
                        logger.warning(f" Не удалось распарсить selectedActsData: {e}")

                templates, unresolved_act_ids = self._map_selected_acts_to_templates(
                    selected_acts_ids,
                    selected_entity_type or data.get("entityType") or fields.get("entityType", "individual"),
                    selected_collateral_option or "no_collateral",
                    data
                )

                # Выбор пользователя приоритетен: фолбэка на стандартный комплект здесь НЕТ.
                # Если не удалось сопоставить ни один выбранный акт — это ошибка, а не повод
                # сгенерировать документы, которых пользователь не просил.
                if not templates:
                    error_message = (
                        "Не удалось подобрать шаблоны для выбранных актов: "
                        + ", ".join(unresolved_act_ids or [selected_acts_ids])
                    )
                    logger.error(f" {error_message}")
                    return {"success": False, "error": error_message, "error_code": "templates_unavailable",
                            "unresolved_act_ids": unresolved_act_ids}

                logger.info(f" Найдено {len(templates)} шаблонов для выбранных актов")
                procedure_type = "custom_selected_acts"

            use_standard_logic = not can_use_selected_acts

            if use_standard_logic:
                templates, procedure_type = self._resolve_standard_templates(
                    data, normalized_template, source_document_type,
                    source_document_type_for_routing, is_kfh,
                )
                unresolved_act_ids = data.pop("_default_unresolved_act_ids", [])
                if not templates:
                    return {
                        "success": False,
                        "error": "Шаблоны выбранной ветки инициирования пока отсутствуют",
                        "error_code": "templates_unavailable",
                        "unresolved_act_ids": unresolved_act_ids,
                    }
            # Если templates не был установлен выше (стандартная логика), он должен быть установлен в блоке else
            if 'templates' not in locals() or templates is None:
                logger.error(" Не удалось определить шаблоны для генерации")
                return {
                    "success": False,
                    "error": "Не удалось определить шаблоны для генерации документов"
                }

            logger.info(f" Полученные данные: {data}")
            logger.info(f" Будет сгенерировано {len(templates)} документов")

            generated_documents = {}
            document_ids = []
            # Акты, которые пользователь выбрал, но сгенерировать не удалось: нет ветки
            # маппинга либо нет файла шаблона. Уходят в ответ, чтобы пользователь узнал
            # о них из интерфейса, а не только из логов.
            # Причину пишет резолвер дерева: «шаблон не готов» юристу понятнее,
            # чем «не поддерживается генерацией».
            unresolved_reasons = data.get("_unresolvedReasons") or {}
            for act_id in unresolved_act_ids:
                logger.warning("Нет шаблона %s: %s", act_id, unresolved_reasons.get(act_id, "нет файла"))
            warnings: List[str] = [
                "Не найден шаблон «" + self._TREE_ACT_LABELS.get(act_id, (act_id, act_id))[1]
                + "». Проверьте выбор актов или добавьте недостающий шаблон."
                for act_id in unresolved_act_ids
            ]

            from morph_utils import get_name_morph, refresh_debtor_case_forms
            warnings.extend(refresh_debtor_case_forms(dict(data), get_name_morph()))

            for doc_type, template_info in templates.items():
                isolated_short = (doc_type == "mortgage_decision"
                                  and self._mortgage_selection(data)["kind"] in ("civil", "military"))
                isolated_mortgage_act = doc_type == "mortgage_full_decision" or isolated_short
                logger.info(f" Генерируем документ: {template_info['name']}")

                # Акт выбран пользователем — резолвим строго, без подмены произвольным .docx
                template_path = self._resolve_template_path(
                    template_info['path'],
                    allow_any_docx_fallback=not can_use_selected_acts and not isolated_mortgage_act
                )
                logger.info(f"Путь к шаблону: {template_path.absolute()}")
                logger.info(f"Шаблон существует: {template_path.exists()}")

                if not template_path.exists():
                    logger.error(f"Шаблон не найден: {template_path.absolute()}")
                    warnings.append(
                        f"«{template_info['name']}» — файл шаблона не найден: {template_path.absolute()}"
                    )
                    continue

                try:
                    doc = Document(str(template_path))
                    logger.info(f"Загружен шаблон: {template_path}")
                    self.set_times_new_roman_11(doc)
                    data["_current_doc_type"] = doc_type
                    from judge_substitution import is_initial_bankruptcy_template
                    data["_judge_substitution_initial"] = is_initial_bankruptcy_template(template_path)
                    self.replace_document_data(doc, data)
                except Exception as error:
                    if not isolated_mortgage_act:
                        raise
                    logger.exception("Не удалось сформировать ипотечное решение")
                    warnings.append(f"«{template_info['name']}» — не удалось сформировать: {error}")
                    continue

                document_id = str(uuid.uuid4())
                document_ids.append(document_id)

                file_path = self.generated_dir / f"{document_id}.docx"
                doc.save(str(file_path))
                self._save_document_meta(document_id, template_info["name"], doc_type, data)

                self.documents[document_id] = {
                    "template_type": template_type,
                    "document_type": doc_type,
                    "document_name": template_info['name'],
                    "file_path": str(file_path),
                    "generation_date": datetime.now().isoformat(),
                    "data": data,
                    "procedure_type": procedure_type,
                }

                generated_documents[doc_type] = {
                    "document_id": document_id,
                    "file_path": str(file_path),
                    "name": template_info['name'],
                    "order": template_info['order']
                }

                logger.info(f" Документ '{template_info['name']}' успешно сгенерирован: {file_path}")

            if "mortgage_full_decision" in generated_documents:
                resolution = str(data.get("claimResolution") or fields.get("claimResolution") or "").strip().lower()
                if resolution in (PARTIAL, DENY):
                    outcome = CLAIM_RESOLUTION_TEXTS[resolution]
                    warnings.append(
                        f"Полное решение содержит исходный текст шаблона. "
                        f"Для исхода «{outcome}» вручную исправьте его мотивировку, требования и суммы."
                    )

            logger.info(f" Сгенерировано документов: {len(generated_documents)}")

            if len(generated_documents) == 0:
                missing_templates = []
                for doc_type, template_info in templates.items():
                    if not template_info['path'].exists():
                        missing_templates.append(f"{template_info['name']} ({template_info['path'].absolute()})")

                error_message = f"Не найдены шаблоны документов. Отсутствующие файлы:\n" + "\n".join(missing_templates)
                logger.error(error_message)
                return {
                    "success": False,
                    "error": error_message
                }

            result = {
                "success": True,
                "documents": generated_documents,
                "document_ids": document_ids,
                "count": len(generated_documents)
            }
            if warnings:
                logger.warning(" Замечания к генерации: " + "; ".join(warnings))
                result["warnings"] = warnings
            return result

        except Exception as e:
            logger.exception("Ошибка при генерации документов")
            return {
                "success": False,
                "error": str(e)
            }

    def _meta_path(self, document_id: str) -> Path:
        return self.generated_dir / f"{document_id}.json"

    def _save_document_meta(self, document_id: str, name: str, doc_type: str,
                            data: Dict[str, Any]) -> None:
        """Подпись акта рядом с файлом: реестр в памяти не переживает перезапуск,
        и без этого скачанный файл назывался бы «document_<uuid>». Из данных
        генерации храним только то, из чего строится имя архива."""
        сведения = {
            "document_name": name,
            "document_type": doc_type,
            "data": {ключ: data.get(ключ) for ключ in ("debtorName", "applicantName")
                     if data.get(ключ)},
        }
        try:
            with open(self._meta_path(document_id), "w", encoding="utf-8") as f:
                json.dump(сведения, f, ensure_ascii=False)
        except OSError as exc:
            logger.warning(f"Не удалось записать подпись акта {document_id}: {exc}")

    def document_meta(self, document_id: str) -> Dict[str, Any]:
        """Сведения об акте: из памяти, иначе из файла подписи рядом с документом."""
        if document_id in self.documents:
            return self.documents[document_id]
        try:
            with open(self._meta_path(document_id), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def documents_store(self, document_ids: List[str]) -> Dict[str, Any]:
        """Реестр для имени архива: память плюс подписи с диска."""
        return {doc_id: self.document_meta(doc_id) for doc_id in document_ids or []}

    def get_document_path(self, document_id: str) -> Optional[str]:
        """
        Получает путь к сгенерированному документу
        """
        if document_id in self.documents:
            return self.documents[document_id]["file_path"]
        return None

    def delete_document(self, document_id: str) -> bool:
        """
        Удаляет сгенерированный документ
        """
        try:
            if document_id in self.documents:
                file_path = self.documents[document_id]["file_path"]

                if os.path.exists(file_path):
                    os.remove(file_path)
                self._meta_path(document_id).unlink(missing_ok=True)

                del self.documents[document_id]

                logger.info(f"Документ {document_id} успешно удален")
                return True
            else:
                logger.warning(f"Документ {document_id} не найден")
                return False

        except Exception as e:
            logger.error(f"Ошибка при удалении документа {document_id}: {str(e)}")
            return False

    def cleanup_old_documents(self, max_age_hours: int = 24) -> int:
        """
        Удаляет сгенерированные акты старше `max_age_hours` и возвращает их число.

        Акты — расходник: юрист скачал и ушёл. Раньше этот метод не вызывался
        ниоткуда, и папка росла бесконечно (в дереве разработки накопилось 376
        файлов на 13 МБ), а `self.documents` держал в памяти полный набор полей
        каждого документа за всё время жизни процесса.

        ОСТОРОЖНО. Метод удаляет файлы пользователя, поэтому границы жёсткие:
        только каталог `generated_dir` без рекурсии, только `*.docx` (и `*.zip`
        в подпапке `zips`), только по возрасту. Никаких «снести каталог».
        """
        removed = 0
        try:
            current_time = datetime.now()
            documents_to_delete = []

            for doc_id, doc_info in self.documents.items():
                generation_time = datetime.fromisoformat(doc_info["generation_date"])
                age_hours = (current_time - generation_time).total_seconds() / 3600

                if age_hours > max_age_hours:
                    documents_to_delete.append(doc_id)

            for doc_id in documents_to_delete:
                if self.delete_document(doc_id):
                    removed += 1

            removed += self._sweep_orphaned_files(max_age_hours)
            if removed:
                logger.info(f"Уборка: удалено {removed} устаревших файлов")

        except Exception as e:
            logger.error(f"Ошибка при очистке старых документов: {str(e)}")
        return removed

    def _sweep_orphaned_files(self, max_age_hours: int) -> int:
        """Подметает файлы, которых нет в `self.documents`.

        Реестр живёт только в памяти, поэтому после перезапуска бэкенда все
        прошлые акты становятся «ничьими» и обычная уборка их не видит. Ориентир
        для них — время модификации файла.
        """
        removed = 0
        cutoff = time.time() - max_age_hours * 3600
        known = {f"{doc_id}.docx" for doc_id in self.documents}

        # glob без рекурсии: подкаталоги (кроме zips ниже) не наши.
        targets = list(self.generated_dir.glob("*.docx"))
        zips_dir = self.generated_dir / "zips"
        if zips_dir.is_dir():
            targets += list(zips_dir.glob("*.zip"))

        for path in targets:
            if path.name in known:
                continue  # актуальный документ этого запуска — не трогаем
            try:
                if not path.is_file() or path.stat().st_mtime > cutoff:
                    continue
                path.unlink()
                if path.suffix == ".docx":
                    path.with_suffix(".json").unlink(missing_ok=True)
                removed += 1
            except OSError as exc:
                logger.debug(f"Не удалось удалить {path}: {exc}")
        return removed
