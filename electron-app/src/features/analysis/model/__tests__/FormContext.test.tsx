import React from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ExtractedData } from '@entities/document';
import {
  FormStateProvider,
  useActs,
  useCollaterals,
  useCreditor,
  useDebtors,
  useFields,
  useFinances,
  useFormDispatch,
  useFormState,
  useObligations,
  useParsedData,
  useSelectedActs,
} from '../FormContext';
import { НАЧАЛЬНОЕ_СОСТОЯНИЕ } from '../formState';

// Селекторные хуки отдают секции её часть состояния. Проверяем, что каждый
// берёт свою часть, и что секция вне провайдера падает громко: молча отданная
// пустая форма читается юристом как «разбор ничего не нашёл».

const данные = {
  fields: {},
  debtors: [{ id: 'd1', name: 'Иванов И. И.' }],
  collaterals: [{ id: 'z1', collateralType: 'auto', objectName: 'Авто', collateralValue: '1' }],
  obligations: [
    { id: 'o1', contractNumber: '1', contractDate: '01.01.2024', obligationType: 'Кредитный' },
  ],
} as unknown as ExtractedData;

const состояние = {
  ...НАЧАЛЬНОЕ_СОСТОЯНИЕ,
  data: данные,
  fields: {
    creditorName: 'ПАО Сбербанк',
    creditorAddress: 'г. Москва',
    creditorPostalAddress: 'а/я 1',
    creditorOgrn: '1027700132195',
    creditorInn: '7707083893',
    totalDebt: '108000',
  },
};

function обёртка({ children }: React.PropsWithChildren) {
  return (
    <FormStateProvider state={состояние} dispatch={() => undefined}>
      {children}
    </FormStateProvider>
  );
}

const читать = <Т,>(хук: () => Т): Т => renderHook(хук, { wrapper: обёртка }).result.current;

describe('селекторные хуки формы', () => {
  it('каждый хук отдаёт свою часть состояния', () => {
    expect(читать(useFormState)).toBe(состояние);
    expect(читать(useParsedData)).toBe(данные);
    expect(читать(useFields)).toBe(состояние.fields);
    expect(читать(useFinances)).toBe(состояние.fields);
    expect(читать(useActs)).toBe(состояние.acts);
    expect(читать(useSelectedActs)).toBe(состояние.acts.selectedActs);
    expect(читать(useDebtors)).toBe(данные.debtors);
    expect(читать(useCollaterals)).toBe(данные.collaterals);
    expect(читать(useObligations)).toBe(данные.obligations);
    expect(typeof читать(useFormDispatch)).toBe('function');
  });

  it('кредитор собирается из правок полей', () => {
    expect(читать(useCreditor)).toEqual({
      name: 'ПАО Сбербанк',
      address: 'г. Москва',
      postalAddress: 'а/я 1',
      ogrn: '1027700132195',
      inn: '7707083893',
    });
  });

  it('без разбора списки пустые, а не undefined', () => {
    const пустая = ({ children }: React.PropsWithChildren) => (
      <FormStateProvider state={НАЧАЛЬНОЕ_СОСТОЯНИЕ} dispatch={() => undefined}>
        {children}
      </FormStateProvider>
    );
    expect(renderHook(useDebtors, { wrapper: пустая }).result.current).toEqual([]);
    expect(renderHook(useCollaterals, { wrapper: пустая }).result.current).toEqual([]);
    expect(renderHook(useObligations, { wrapper: пустая }).result.current).toEqual([]);
    expect(renderHook(useCreditor, { wrapper: пустая }).result.current.name).toBe('');
  });

  it('секция вне провайдера падает, а не отдаёт пустую форму', () => {
    expect(() => renderHook(useFormState)).toThrow(/вне FormStateProvider/);
  });
});
