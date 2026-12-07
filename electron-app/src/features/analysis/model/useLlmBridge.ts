// Мост фоновой проверки полей: собрать значения формы для теневой сверки,
// показать пометки и провести «Подставить» до нужного поля.
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Debtor } from '@entities/debtor';
import type { Obligation } from '@entities/obligation';
import type { ThirdParty } from '@entities/party';
import { parseFieldKey } from '../lib/fieldPath';
import { useLlmChecks } from '../lib/useLlmChecks';
import type { FormAction, FormState } from './formState';
import type { Fields } from './fieldsReducer';

/** Плоская карта «ключ поля формы → значение» для теневой проверки. Формат
 *  ключей массивов (`debtors[0].inn`) — тот же, что у fieldQuality: подсказка
 *  должна лечь на конкретную строку, а не на блок целиком. */
export function fieldValueMap(поля: Fields, данные: FormState['data']): Record<string, string> {
  const карта: Record<string, string> = {
    courtName: поля.courtName || '',
    courtAddress: поля.courtAddress || '',
    representativeName: поля.representativeName || '',
  };
  (данные?.debtors || []).forEach((d, i) => {
    карта[`debtors[${i}].name`] = d.name || '';
    карта[`debtors[${i}].address`] = d.address || '';
    карта[`debtors[${i}].inn`] = d.inn || '';
    карта[`debtors[${i}].birthDate`] = d.birthDate || '';
    карта[`debtors[${i}].birthPlace`] = d.birthPlace || '';
    карта[`debtors[${i}].passportSeries`] = d.passportSeries || '';
    карта[`debtors[${i}].passportNumber`] = d.passportNumber || '';
  });
  (данные?.thirdParties || []).forEach((t, i) => {
    карта[`thirdParties[${i}].name`] = t.name || '';
    карта[`thirdParties[${i}].address`] = t.address || '';
    карта[`thirdParties[${i}].inn`] = t.inn || '';
  });
  (данные?.mortgageProperties || []).forEach((p, i) => {
    карта[`mortgageProperties[${i}].description`] = p.description || '';
    карта[`mortgageProperties[${i}].cadastralNumber`] = p.cadastralNumber || '';
    карта[`mortgageProperties[${i}].address`] = p.address || '';
    карта[`mortgageProperties[${i}].value`] = p.value || '';
    карта[`mortgageProperties[${i}].startingPrice`] = p.startingPrice || '';
    карта[`mortgageProperties[${i}].npcStrategy`] = p.npcStrategy || '';
    карта[`mortgageProperties[${i}].appraisalReport`] = p.appraisalReport || '';
    карта[`mortgageProperties[${i}].egrnRecord`] = p.egrnRecord || '';
    карта[`mortgageProperties[${i}].dduContract`] = p.dduContract || '';
    карта[`mortgageProperties[${i}].dduDate`] = p.dduDate || '';
  });
  (данные?.obligations || []).forEach((o, i) => {
    карта[`obligations[${i}].obligationType`] = o.obligationType || '';
    карта[`obligations[${i}].contractNumber`] = o.contractNumber || '';
    карта[`obligations[${i}].contractDate`] = o.contractDate || '';
    карта[`obligations[${i}].collectionPeriodFrom`] = o.collectionPeriodFrom || '';
    карта[`obligations[${i}].collectionPeriodTo`] = o.collectionPeriodTo || '';
  });
  return карта;
}

interface Вход {
  state: FormState;
  dispatch: React.Dispatch<FormAction>;
  llmCheckJobId: string | undefined;
  /** Правка записи списка: значение из баннера должно лечь в карточку. */
  updateDebtor: (index: number, field: keyof Debtor, value: string) => void;
  updateThirdParty: (index: number, field: keyof ThirdParty, value: string) => void;
  updateObligation: (index: number, patch: Partial<Obligation>) => void;
}

export function useLlmBridge({
  state,
  dispatch,
  llmCheckJobId,
  updateDebtor,
  updateThirdParty,
  updateObligation,
}: Вход) {
  const checks = useLlmChecks(llmCheckJobId, state.data?.fieldQuality);

  const issues = useMemo(
    () => [...(state.data?.fieldIssues || []), ...checks.issues],
    [state.data?.fieldIssues, checks.issues],
  );

  const values = useMemo(() => fieldValueMap(state.fields, state.data), [state.fields, state.data]);

  // Маршрут «Подставить» держим в ref: ссылка на обработчик остаётся стабильной,
  // и правка поля не перерисовывает всю форму на каждой клавише.
  const применить = useRef<(field: string, value: string) => void>(() => undefined);
  применить.current = (field, value) => {
    const путь = parseFieldKey(field);
    if (!путь) {
      dispatch({ type: 'field/set', field, value });
      return;
    }
    if (путь.list === 'debtors') updateDebtor(путь.index, путь.sub as keyof Debtor, value);
    else if (путь.list === 'thirdParties') {
      updateThirdParty(путь.index, путь.sub as keyof ThirdParty, value);
    } else if (путь.list === 'obligations') {
      updateObligation(путь.index, { [путь.sub]: value } as Partial<Obligation>);
    }
  };
  const applyValue = useCallback(
    (field: string, value: string) => применить.current(field, value),
    [],
  );

  // Подстановка в ПУСТОЕ поле: бэкенд отдаёт её только при всех пяти условиях
  // сразу. Если юрист уже что-то ввёл сам, его ввод не трогаем.
  useEffect(() => {
    if (!checks.fills.length) return;
    dispatch({ type: 'llm/fill', fills: checks.fills });
  }, [checks.fills, dispatch]);

  return { checks, issues, values, applyValue };
}
