// Запросы фоновой проверки полей моделью.

import { webApi } from '@shared/api';
import type { LlmChecksStatus, LlmHintsStatus } from '@shared/api';

// ── Теневые LLM-подсказки ──
// Тоже всегда через webApi, по той же причине, что и конвертер: жизненным
// циклом сайдкара владеет backend, а не интерфейс.
export const llmWarmup = (): Promise<void> => webApi.llmWarmup!();

export const llmHintsStart = (
  rawText: string,
  regex: Record<string, string>,
  mortgageKind?: string,
): Promise<{ job_id: string }> => webApi.llmHintsStart!(rawText, regex, mortgageKind);

export const llmHintsStatus = (jobId: string): Promise<LlmHintsStatus> =>
  webApi.llmHintsStatus!(jobId);

export const llmHintsCancel = (jobId: string): Promise<void> => webApi.llmHintsCancel!(jobId);

export const llmChecksStatus = (jobId: string): Promise<LlmChecksStatus> =>
  webApi.llmChecksStatus!(jobId);

export const llmChecksCancel = (jobId: string): Promise<void> => webApi.llmChecksCancel!(jobId);
