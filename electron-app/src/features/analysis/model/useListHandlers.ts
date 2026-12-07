// Обработчики списков разбора: добавить, править по индексу, удалить. Правила
// одни и те же для всех девяти списков и живут в listsReducer.
import React, { useMemo } from 'react';
import type { Collateral, MortgageProperty } from '@entities/collateral';
import type { Creditor } from '@entities/creditor';
import type { Debtor, Heir } from '@entities/debtor';
import type { Obligation } from '@entities/obligation';
import type { PartyLite, ThirdParty } from '@entities/party';
import type { FormAction } from './formState';
import type { ListKey } from './listsReducer';

/** Первого должника зеркалим в плоские поля: одно-должниковые потоки и падежи
 *  читают их, а не список. */
const ПЛОСКИЕ_ПОЛЯ_ДОЛЖНИКА: Record<string, string> = {
  name: 'applicantName',
  address: 'applicantAddress',
  inn: 'inn',
  ogrn: 'ogrn',
  ogrnip: 'ogrnip',
  birthDate: 'birthDate',
  birthPlace: 'birthPlace',
  snils: 'snils',
};

export interface ListHandlers {
  addCollateral: () => void;
  updateCollateral: (index: number, field: keyof Collateral, value: string) => void;
  removeCollateral: (index: number) => void;
  addObligation: () => void;
  updateObligation: (index: number, patch: Partial<Obligation>) => void;
  removeObligation: (index: number) => void;
  addThirdParty: () => void;
  updateThirdParty: (index: number, field: keyof ThirdParty, value: string) => void;
  removeThirdParty: (index: number) => void;
  addCreditor: () => void;
  updateCreditor: (index: number, field: keyof Creditor, value: string) => void;
  removeCreditor: (index: number) => void;
  addMortgageProperty: () => void;
  updateMortgageProperty: (index: number, field: keyof MortgageProperty, value: string) => void;
  removeMortgageProperty: (index: number) => void;
  addCoborrower: () => void;
  updateCoborrower: (index: number, field: keyof PartyLite, value: string) => void;
  removeCoborrower: (index: number) => void;
  addGuarantor: () => void;
  updateGuarantor: (index: number, field: keyof PartyLite, value: string) => void;
  removeGuarantor: (index: number) => void;
  addHeir: () => void;
  updateHeir: (index: number, field: keyof Heir, value: string) => void;
  removeHeir: (index: number) => void;
  addDebtor: () => void;
  updateDebtor: (index: number, field: keyof Debtor, value: string) => void;
  removeDebtor: (index: number) => void;
}

export function useListHandlers(dispatch: React.Dispatch<FormAction>): ListHandlers {
  return useMemo(() => {
    const добавить = (list: ListKey) => () => dispatch({ type: 'list/add', list });
    const удалить = (list: ListKey) => (index: number) =>
      dispatch({ type: 'list/remove', list, index });
    const правитьПоле =
      <T>(list: ListKey) =>
      (index: number, field: keyof T, value: string) =>
        dispatch({ type: 'list/patch', list, index, patch: { [field]: value } });

    const updateObligation = (index: number, patch: Partial<Obligation>) =>
      dispatch({ type: 'list/patch', list: 'obligations', index, patch });

    const updateDebtor = (index: number, field: keyof Debtor, value: string) => {
      dispatch({ type: 'list/patch', list: 'debtors', index, patch: { [field]: value } });
      if (index !== 0) return;
      const плоское = ПЛОСКИЕ_ПОЛЯ_ДОЛЖНИКА[field as string];
      if (!плоское) return;
      dispatch({ type: 'field/set', field: плоское, value });
      if (field === 'inn') dispatch({ type: 'field/set', field: 'companyInn', value });
    };

    return {
      addCollateral: добавить('collaterals'),
      updateCollateral: правитьПоле<Collateral>('collaterals'),
      removeCollateral: удалить('collaterals'),
      addObligation: добавить('obligations'),
      updateObligation,
      removeObligation: удалить('obligations'),
      addThirdParty: добавить('thirdParties'),
      updateThirdParty: правитьПоле<ThirdParty>('thirdParties'),
      removeThirdParty: удалить('thirdParties'),
      addCreditor: добавить('creditors'),
      updateCreditor: правитьПоле<Creditor>('creditors'),
      removeCreditor: удалить('creditors'),
      addMortgageProperty: добавить('mortgageProperties'),
      updateMortgageProperty: правитьПоле<MortgageProperty>('mortgageProperties'),
      removeMortgageProperty: удалить('mortgageProperties'),
      addCoborrower: добавить('coborrowers'),
      updateCoborrower: правитьПоле<PartyLite>('coborrowers'),
      removeCoborrower: удалить('coborrowers'),
      addGuarantor: добавить('guarantors'),
      updateGuarantor: правитьПоле<PartyLite>('guarantors'),
      removeGuarantor: удалить('guarantors'),
      addHeir: добавить('heirs'),
      updateHeir: правитьПоле<Heir>('heirs'),
      removeHeir: удалить('heirs'),
      addDebtor: добавить('debtors'),
      updateDebtor,
      removeDebtor: удалить('debtors'),
    };
  }, [dispatch]);
}
