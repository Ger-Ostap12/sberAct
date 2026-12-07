// Состояние формы полей: один редьюсер вместо пятнадцати useState.
//
// Домены разведены по файлам (`listsReducer`, `fieldsReducer`, `actsReducer`) и
// проверяются без рендера; здесь только их сборка и действия верхнего уровня.
import type { ExtractedData } from '@entities/document';
import { listsReducer, type ListAction } from './listsReducer';
import { fieldsReducer, type Fields, type FieldsAction } from './fieldsReducer';
import { actsReducer, НАЧАЛЬНЫЕ_АКТЫ, type ActsAction, type ActsState } from './actsReducer';

export interface FormState {
  /** Идёт разбор документа: форма показывает ожидание. */
  analyzing: boolean;
  /** Разбор: стороны, финансы, залог, обязательства. */
  data: ExtractedData | null;
  /** Отказ разбора — текст для юриста. */
  error: string | null;
  /** Правки полей юристом поверх разбора. */
  fields: Fields;
  acts: ActsState;
  notices: { collateral: string | null; debtors: string | null };
}

export const НАЧАЛЬНОЕ_СОСТОЯНИЕ: FormState = {
  analyzing: true,
  data: null,
  error: null,
  fields: {},
  acts: НАЧАЛЬНЫЕ_АКТЫ,
  notices: { collateral: null, debtors: null },
};

type ОбщиеДействия =
  | { type: 'analyzing/set'; value: boolean }
  | { type: 'data/set'; value: ExtractedData | null }
  | { type: 'error/set'; value: string | null }
  | { type: 'fields/replace'; value: Fields }
  | { type: 'notice/collateral'; value: string | null }
  | { type: 'notice/debtors'; value: string | null };

export type FormAction = ОбщиеДействия | ListAction | FieldsAction | ActsAction;

const СПИСКИ = new Set<string>(['list/add', 'list/patch', 'list/remove']);
const ПОЛЯ = new Set<string>(['field/set', 'creditor/pick', 'courtName/set', 'llm/fill']);

export function formReducer(состояние: FormState, действие: FormAction): FormState {
  switch (действие.type) {
    case 'analyzing/set':
      return { ...состояние, analyzing: действие.value };
    case 'data/set':
      return { ...состояние, data: действие.value };
    case 'error/set':
      return { ...состояние, error: действие.value };
    case 'fields/replace':
      // Разбор пришёл целиком: прежние правки юриста заменяются, а не сливаются.
      return { ...состояние, fields: действие.value };
    case 'notice/collateral':
      return { ...состояние, notices: { ...состояние.notices, collateral: действие.value } };
    case 'notice/debtors':
      return { ...состояние, notices: { ...состояние.notices, debtors: действие.value } };
    default:
      break;
  }

  if (СПИСКИ.has(действие.type)) {
    const данные = listsReducer(состояние.data, действие as ListAction);
    return данные === состояние.data ? состояние : { ...состояние, data: данные };
  }

  if (ПОЛЯ.has(действие.type)) {
    const поля = fieldsReducer(состояние.fields, действие as FieldsAction);
    return поля === состояние.fields ? состояние : { ...состояние, fields: поля };
  }

  const акты = actsReducer(состояние.acts, действие as ActsAction);
  return акты === состояние.acts ? состояние : { ...состояние, acts: акты };
}
