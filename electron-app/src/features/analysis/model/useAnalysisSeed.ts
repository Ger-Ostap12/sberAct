// Засев формы: данные разбора приходят пропсом из загрузки, рекомендации
// бэкенда применяются один раз, ожидание ограничено.
import React, { useEffect } from 'react';
import type { DocumentData, ExtractedData } from '@entities/document';
import { readRecommendations } from '../lib/recommendations';
import { cleanFlatFields } from '../lib/seedFields';
import { seedForm } from '../lib/seedFromExtracted';
import type { FormAction, FormState } from './formState';

/** Дольше этого ждать нечего: разбор уже выполнен на шаге загрузки. */
const ПРЕДЕЛ_ОЖИДАНИЯ_МС = 25000;

interface Вход {
  state: FormState;
  dispatch: React.Dispatch<FormAction>;
  documentData: DocumentData;
  extractedData: ExtractedData | undefined;
  isMortgage: boolean;
}

export function useAnalysisSeed({
  state,
  dispatch,
  documentData,
  extractedData,
  isMortgage,
}: Вход): void {
  const { analyzing, data, acts } = state;
  const { recommendationsApplied, selectedActs } = acts;

  useEffect(() => {
    if (!documentData) {
      dispatch({ type: 'analyzing/set', value: false });
      return;
    }

    if (extractedData) {
      const засев = seedForm(extractedData, isMortgage);
      dispatch({ type: 'data/set', value: засев.data });
      dispatch({ type: 'fields/replace', value: засев.fields });
      if (засев.debtorsNotice) dispatch({ type: 'notice/debtors', value: засев.debtorsNotice });
      if (засев.mortgageKind) dispatch({ type: 'mortgageKind/set', value: засев.mortgageKind });
      dispatch({ type: 'analyzing/set', value: false });
      return;
    }

    // Запасной путь: данные берём у Electron. Ответ асинхронный — раньше промис
    // использовался как значение, и в разбор попадал он сам.
    void (async () => {
      const данные = await window.electronAPI?.getExtractedData();
      if (данные) {
        dispatch({ type: 'data/set', value: данные });
        dispatch({ type: 'fields/replace', value: cleanFlatFields(данные, isMortgage) });
      }
      dispatch({ type: 'analyzing/set', value: false });
    })();
  }, [documentData, extractedData, isMortgage, dispatch]);

  // Рекомендации применяются после инициализации актов и получения данных —
  // и только один раз, иначе ручной выбор юриста возвращался бы к автомату.
  useEffect(() => {
    if (selectedActs.length === 0 || !data || recommendationsApplied) return;
    const рекомендации = readRecommendations(data);
    if (!рекомендации) return;

    if (рекомендации.entityType) {
      dispatch({ type: 'entityType/set', value: рекомендации.entityType });
    }
    if (рекомендации.collateralOption) {
      dispatch({ type: 'collateralOption/set', value: рекомендации.collateralOption });
    }
    if (рекомендации.debtorStatus) {
      dispatch({ type: 'debtorStatus/set', value: рекомендации.debtorStatus });
    }
    if (рекомендации.applicationKind) {
      dispatch({ type: 'applicationKind/set', value: рекомендации.applicationKind });
    }
    if (рекомендации.selfBankruptcy !== undefined) {
      dispatch({ type: 'selfBankruptcy/set', value: рекомендации.selfBankruptcy });
    }
    dispatch({ type: 'recommendations/applied', value: true });
  }, [selectedActs.length, data, recommendationsApplied, dispatch]);

  // Предел ожидания: без него форма висит с кругом, и юрист не знает, ждать ли.
  useEffect(() => {
    const таймер = setTimeout(() => {
      if (analyzing) {
        dispatch({ type: 'analyzing/set', value: false });
        dispatch({ type: 'error/set', value: 'Превышено время ожидания анализа документа' });
      }
    }, ПРЕДЕЛ_ОЖИДАНИЯ_МС);
    return () => clearTimeout(таймер);
  }, [analyzing, dispatch]);
}
