// Запросы по документу дела: разбор и журнал правок.

import { guarded, isLlmHintsEnabled } from '@shared/lib';
import { webApi } from '@shared/api';
import { getApi } from '@shared/desktop';
import type { AnalysisResult, PickedFile } from '@shared/api';
import type { ExtractedData } from './model';

export const analyzeDocument = (input: File | PickedFile): Promise<AnalysisResult> =>
  guarded('Не удалось проанализировать документ.', () =>
    getApi().analyzeDocument(input, isLlmHintsEnabled()),
  );

export const analyzeText = (text: string, pageCount?: number): Promise<AnalysisResult> =>
  guarded('Не удалось проанализировать текст.', () =>
    getApi().analyzeText(text, pageCount, isLlmHintsEnabled()),
  );

export const getExtractedData = (): Promise<ExtractedData | null> =>
  guarded('Не удалось выполнить действие.', () => getApi().getExtractedData());

/** Журнал правок: пишется локально при генерации, наружу не уходит (7.13). */
export const journalAppend = (rows: unknown[]): Promise<void> => webApi.journalAppend!(rows);

export const journalText = (): Promise<string> => webApi.journalText!();
