// Контекст формы полей: состояние и отправка действий без проброса пропсов
// через каждую секцию. Селекторные хуки дают секции ровно её часть состояния.
//
// Редьюсер держит экран формы, а провайдер только раздаёт его значение: двух
// источников правды быть не должно.
import React, { createContext, useContext, useMemo } from 'react';
import type { SelectedAct } from '@entities/act';
import type { Collateral } from '@entities/collateral';
import type { Debtor } from '@entities/debtor';
import type { ExtractedData } from '@entities/document';
import type { Obligation } from '@entities/obligation';
import type { FormAction, FormState } from './formState';
import type { Fields } from './fieldsReducer';
import type { ActsState } from './actsReducer';

interface Значение {
  state: FormState;
  dispatch: React.Dispatch<FormAction>;
}

const Контекст = createContext<Значение | null>(null);

export function FormStateProvider({
  state,
  dispatch,
  children,
}: React.PropsWithChildren<Значение>) {
  const значение = useMemo(() => ({ state, dispatch }), [state, dispatch]);
  return <Контекст.Provider value={значение}>{children}</Контекст.Provider>;
}

function useFormValue(): Значение {
  const значение = useContext(Контекст);
  // Отсутствие провайдера — ошибка сборки экрана, а не состояние данных:
  // молча отдавать пустую форму нельзя, юрист решит, что разбор пуст.
  if (!значение) throw new Error('Секция формы вне FormStateProvider');
  return значение;
}

export const useFormState = (): FormState => useFormValue().state;
export const useFormDispatch = (): React.Dispatch<FormAction> => useFormValue().dispatch;

/** Разбор целиком: стороны, финансы, залог. */
export const useParsedData = (): ExtractedData | null => useFormValue().state.data;

/** Правки полей поверх разбора. */
export const useFields = (): Fields => useFormValue().state.fields;

/** Состояние выбора актов и статусов. */
export const useActs = (): ActsState => useFormValue().state.acts;

export const useSelectedActs = (): SelectedAct[] => useFormValue().state.acts.selectedActs;

export const useDebtors = (): Debtor[] => useFormValue().state.data?.debtors ?? [];

export const useCollaterals = (): Collateral[] => useFormValue().state.data?.collaterals ?? [];

export const useObligations = (): Obligation[] => useFormValue().state.data?.obligations ?? [];

/** Данные кредитора из правок полей. */
export const useCreditor = (): {
  name: string;
  address: string;
  postalAddress: string;
  ogrn: string;
  inn: string;
} => {
  const поля = useFormValue().state.fields;
  return {
    name: поля.creditorName ?? '',
    address: поля.creditorAddress ?? '',
    postalAddress: поля.creditorPostalAddress ?? '',
    ogrn: поля.creditorOgrn ?? '',
    inn: поля.creditorInn ?? '',
  };
};

/** Финансовые поля: секция финансов читает только их. */
export const useFinances = (): Fields => useFormValue().state.fields;
