// Правка полей формы. Здесь живут правила подстановки: выбор кредитора из
// реестра, дефолты суда, автозаполнение по проверке LLM. Чистые функции —
// проверяются без рендера формы.
import type { Bank } from '@shared/constants';
import { findCourtDefaults } from '@shared/lib';
import { FNS_CREDITOR_KEY, isFnsCreditor } from '@shared/lib';

export type Fields = Record<string, string>;

/** Поля кредитора, которые заполняются из реестра и чистятся вместе. */
const ПОЛЯ_КРЕДИТОРА = [
  'creditorName',
  'creditorAddress',
  'creditorPostalAddress',
  'creditorOgrn',
  'creditorInn',
] as const;

export type FieldsAction =
  | { type: 'field/set'; field: string; value: string }
  | { type: 'creditor/pick'; value: string; banks: Bank[] }
  | { type: 'courtName/set'; value: string }
  | { type: 'llm/fill'; fills: { field: string; value: string }[] };

function пусто(): Fields {
  return Object.fromEntries(ПОЛЯ_КРЕДИТОРА.map((поле) => [поле, '']));
}

export function fieldsReducer(состояние: Fields, действие: FieldsAction): Fields {
  switch (действие.type) {
    case 'field/set':
      return { ...состояние, [действие.field]: действие.value };

    case 'creditor/pick': {
      const { value, banks } = действие;
      // «ФНС»: уже распознанное детальное имя налогового органа и его адрес не
      // затираем, иначе юрист потеряет номер инспекции.
      if (value === FNS_CREDITOR_KEY)
        return {
          ...состояние,
          creditorName: isFnsCreditor(состояние.creditorName)
            ? (состояние.creditorName ?? '')
            : 'ФНС России',
        };
      const банк = value ? banks.find((b) => b.display === value) : undefined;
      if (банк)
        return {
          ...состояние,
          creditorName: value,
          creditorAddress: банк.address,
          // Почтового адреса в справочнике нет — поле ручное, чистим.
          creditorPostalAddress: '',
          creditorOgrn: банк.ogrn,
          creditorInn: банк.inn,
        };
      // «Другой банк» и пустой выбор: автозаполненное убираем, ввод ручной.
      return { ...состояние, ...пусто() };
    }

    case 'courtName/set': {
      const следующие: Fields = { ...состояние, courtName: действие.value };
      const дефолты = findCourtDefaults(действие.value);
      if (!дефолты) return следующие;
      // Уже введённое юристом не затираем: справочник — подсказка, не истина.
      if (!следующие.courtEmail) следующие.courtEmail = дефолты.email;
      if (!следующие.courtSite) следующие.courtSite = дефолты.site;
      if (!следующие.courtAddress && дефолты.address) следующие.courtAddress = дефолты.address;
      // Родительный падеж — якорь для акта: верная форма известного суда
      // минует морфологию бэкенда.
      if (!следующие.mortgageCourtNameGenitive)
        следующие.mortgageCourtNameGenitive = дефолты.genitive;
      return следующие;
    }

    case 'llm/fill': {
      const следующие = { ...состояние };
      let изменилось = false;
      for (const { field, value } of действие.fills) {
        // Занятое поле не трогаем: проверка LLM заполняет только пустое.
        if (!value || (следующие[field] || '').trim()) continue;
        следующие[field] = value;
        изменилось = true;
      }
      return изменилось ? следующие : состояние;
    }
  }
}
