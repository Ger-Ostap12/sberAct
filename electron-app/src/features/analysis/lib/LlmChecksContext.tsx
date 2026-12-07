import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { journalAppend } from '@entities/document';
import { LlmCheckResult } from '@shared/api';
import { markEvent } from '@entities/document';
import { fieldLabel } from '../sections/FieldIssuesPanel';
import { LlmChecks } from './useLlmChecks';

/**
 * Доступ к фоновой проверке полей из любой секции формы.
 *
 * Хук `useLlmChecks` живёт на верхнем уровне и опрашивает задачу; контекст
 * нужен, чтобы баннер расхождения стоял ПОД СВОИМ ПОЛЕМ, а не общим списком:
 * спор о значении решается рядом с полем, а не в другом конце формы.
 *
 * Подстановку делает ЮРИСТ кнопкой. Правило «слой не подставляет значение сам»
 * этим не нарушается: контекст лишь передаёт наверх его решение.
 */

export interface LlmChecksValue {
  running: boolean;
  checksDone: number;
  checksTotal: number;
  /** Поле, которое считается прямо сейчас. */
  current?: string | null | undefined;
  /** Исход по полю; закрытые решением юриста не возвращаются. */
  resultFor: (field: string) => LlmCheckResult | undefined;
  /** Подставить значение проверки в поле — действие юриста. */
  apply: (field: string, value: string) => void;
  /** «Оставить своё»: по этому полю баннер больше не показывается. */
  dismiss: (field: string) => void;
  /** Пометка показана юристу — событие журнала (7.13). */
  noteShown: (field: string, parsed?: string, value?: string) => void;
}

const EMPTY: LlmChecksValue = {
  running: false,
  checksDone: 0,
  checksTotal: 0,
  current: null,
  resultFor: () => undefined,
  apply: () => undefined,
  dismiss: () => undefined,
  noteShown: () => undefined,
};

const LlmChecksContext = createContext<LlmChecksValue>(EMPTY);

export const useLlmChecksContext = (): LlmChecksValue => useContext(LlmChecksContext);

interface ProviderProps {
  checks: LlmChecks;
  /** Куда записать значение, если юрист нажал «Подставить». */
  onApply: (field: string, value: string) => void;
  /** Имя заявления — по нему строки журнала собираются в дело. */
  documentName?: string;
  children: React.ReactNode;
}

export const LlmChecksProvider: React.FC<ProviderProps> = ({
  checks,
  onApply,
  documentName,
  children,
}) => {
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const dismissOnly = useCallback((field: string) => {
    setClosed((prev) => {
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  }, []);

  const dismiss = useCallback(
    (field: string) => {
      const result = checks.resultFor(field);
      void journalAppend([
        markEvent(field, 'закрыта', result?.parsed, result?.value || '', documentName, fieldLabel),
      ]);
      dismissOnly(field);
    },
    [checks, documentName, dismissOnly],
  );

  const apply = useCallback(
    (field: string, value: string) => {
      onApply(field, value);
      // Судьба пометки пишется там, где решение принято: восстановить её потом
      // по значениям полей невозможно — юрист мог вписать то же самое руками.
      const result = checks.resultFor(field);
      void journalAppend([
        markEvent(field, 'принята', result?.parsed, value, documentName, fieldLabel),
      ]);
      // Решение принято — баннер сворачивается, источник значения остаётся виден
      // в карте доверия.
      dismissOnly(field);
    },
    [onApply, dismissOnly, checks, documentName],
  );

  const noteShown = useCallback(
    (field: string, parsed?: string, value?: string) => {
      void journalAppend([markEvent(field, 'показана', parsed, value, documentName, fieldLabel)]);
    },
    [documentName],
  );

  const value = useMemo<LlmChecksValue>(
    () => ({
      running: checks.running,
      checksDone: checks.checksDone,
      checksTotal: checks.checksTotal,
      current: checks.current,
      resultFor: (field: string) => (closed.has(field) ? undefined : checks.resultFor(field)),
      apply,
      dismiss,
      noteShown,
    }),
    [checks, closed, apply, dismiss, noteShown],
  );

  return <LlmChecksContext.Provider value={value}>{children}</LlmChecksContext.Provider>;
};
