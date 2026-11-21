"""Генератор синтетических заявлений: одно дело в разных формах."""

from typing import Dict, Tuple

CASE = {
    "court": "Арбитражный суд Ростовской области",
    "creditor": "ПАО Сбербанк",
    "creditorInn": "7707083893",
    "creditorOgrn": "1027700132195",
    "debtor": "Иванов Иван Иванович",
    "debtorInn": "616270859982",
    "debtorBirth": "12.07.1980",
    "debtorAddress": "344002, г. Ростов-на-Дону, ул. Станиславского, д. 8а",
    "caseNumber": "А53-10433/2026",
    "contractNumber": "052/5221/20199-199102",
    "contractDate": "15.12.2022",
    "total": "150 000,00",
    "principal": "120 000,00",
    "interest": "25 000,00",
    "forfeit": "5 000,00",
    "duty": "10 000,00",
}

# Первый набор подписей — как в корпусе, остальные равнозначны по реестру.
LABEL_SETS = {
    "корпус": {
        "creditor": "Кредитор", "debtor": "Должник", "inn": "ИНН",
        "ogrn": "ОГРН", "birth": "Дата рождения", "address": "Адрес",
    },
    "синонимы": {
        "creditor": "Заявитель", "debtor": "Заёмщик", "inn": "ИНН",
        "ogrn": "ОГРН", "birth": "Дата рождения", "address": "Адрес регистрации",
    },
    "капсом": {
        "creditor": "КРЕДИТОР", "debtor": "ДОЛЖНИК", "inn": "ИНН",
        "ogrn": "ОГРН", "birth": "ДАТА РОЖДЕНИЯ", "address": "АДРЕС",
    },
    "со-уточнением": {
        "creditor": "Заявитель (Кредитор)", "debtor": "Должник (ответчик)",
        "inn": "ИНН", "ogrn": "ОГРН", "birth": "Дата рождения",
        "address": "Адрес места жительства",
    },
    "сокращениями": {
        "creditor": "Взыскатель", "debtor": "Должник", "inn": "ИНН",
        "ogrn": "ОГРН", "birth": "Дата рожд.", "address": "Местонахождение",
    },
}

LAYOUTS = ("строкой", "переносом", "тире", "табуляцией", "склейкой", "стопкой")

# Канон в ответах не меняется, поэтому каждый набор — проверка устойчивости.
VALUE_SETS = {
    "корпус": {},
    "точка-десятичная": {
        "total": "150000.00", "principal": "120000.00",
        "interest": "25000.00", "forfeit": "5000.00", "duty": "10000.00",
    },
    "неразрывные-пробелы": {
        "total": "150 000,00", "principal": "120 000,00",
        "interest": "25 000,00", "forfeit": "5 000,00",
        "duty": "10 000,00",
    },
    "дата-косой-чертой": {"contractDate": "15/12/2022", "debtorBirth": "12/07/1980"},
    "дата-словами": {"contractDate": "15 декабря 2022", "debtorBirth": "12 июля 1980"},
}

# Приманки: числа, похожие на поля, каждое однажды утекало в поле.
TRAPS = (
    "В соответствии с п. 2 ст. 213.24 Закона о банкротстве требование подлежит включению.",
    "Реквизиты для перечисления: счёт 40817/810/2014, корр. счёт 30101810600000000602.",
    "Ранее вынесен судебный приказ № 2-3-2444/2025 по делу о взыскании.",
    "Квитанция о внесении на депозитный счёт суда 25 000 руб. (приложение № 3).",
    "Телефон для связи: 8 (863) 300-00-00, доб. 1234.",
    "Опубликовано в газете «Коммерсантъ» № 177 от 20.09.2025.",
)

# Суммы сверяются числом: форма записи зависит от вёрстки, сойтись обязано значение.
EXPECTED_AMOUNTS = {
    "totalDebt": "150000.00",
    "principalDebt": "120000.00",
    "interest": "25000.00",
    "forfeit": "5000.00",
}


def _pair(label: str, value: str, layout: str) -> str:
    if layout == "переносом":
        return f"{label}:\n{value}"
    if layout == "тире":
        return f"{label} — {value}"
    if layout == "табуляцией":
        return f"{label}:\t{value}"
    if layout == "склейкой":
        return f"{label}:{value}"
    if layout == "стопкой":
        # Двухколоночная шапка после pdf2docx.
        return f"{label}:\t\t\n\t{value}"
    return f"{label}: {value}"


def build(labels: str = "корпус", layout: str = "строкой",
          values: Dict[str, str] | None = None) -> Tuple[str, Dict[str, str]]:
    """Текст заявления и ожидаемые поля."""
    data = dict(CASE)
    data.update(values or {})
    L = LABEL_SETS[labels]
    text = "\n".join([
        CASE["court"],
        f"Дело № {data['caseNumber']}",
        _pair(L["creditor"], data["creditor"], layout),
        _pair(L["inn"], data["creditorInn"], layout),
        _pair(L["ogrn"], data["creditorOgrn"], layout),
        _pair(L["debtor"], data["debtor"], layout),
        _pair(L["inn"], data["debtorInn"], layout),
        _pair(L["birth"], data["debtorBirth"], layout),
        _pair(L["address"], data["debtorAddress"], layout),
        "ЗАЯВЛЕНИЕ",
        "о включении в реестр требований кредиторов",
        f"Между Банком и должником заключен кредитный договор "
        f"№ {data['contractNumber']} от {data['contractDate']}.",
        f"Задолженность по договору составляет {data['total']} руб., в том числе: "
        f"{data['principal']} руб. – основной долг, "
        f"{data['interest']} руб. – проценты, "
        f"{data['forfeit']} руб. – неустойка.",
        f"Государственная пошлина: {data['duty']} руб.",
        "ПРОСИТ СУД:",
        f"Включить в третью очередь реестра требований кредиторов требование "
        f"в размере {data['total']} руб.",
    ])
    expected = {
        "caseNumber": CASE["caseNumber"],
        "debtorName": CASE["debtor"],
        "contractNumber": CASE["contractNumber"],
        "contractDate": CASE["contractDate"],
        "birthDate": CASE["debtorBirth"],
    }
    return text, expected


def build_with_traps(labels: str = "корпус", layout: str = "строкой"):
    """То же дело с приманками в теле: ответы обязаны не измениться."""
    text, expected = build(labels, layout)
    head, _, tail = text.partition("ПРОСИТ СУД:")
    return head + "\n".join(TRAPS) + "\nПРОСИТ СУД:" + tail, expected
