// Правила опроса задачи конвертера. Задача идёт на сервере, и один обрыв
// keep-alive не повод её «ронять».
import type { AppFailure, ConvertJobStatus } from '@shared/api';

export const POLL_INTERVAL_MS = 1500;

/** Столько подряд неудачных опросов терпим. */
export const POLL_MAX_FAILURES = 6;

const POLL_BACKOFF = 1.7;

/** Пауза перед следующим опросом: после обрыва она растёт. */
export const pollDelay = (failures: number): number =>
  failures === 0 ? POLL_INTERVAL_MS : POLL_INTERVAL_MS * POLL_BACKOFF ** failures;

/** Пора перестать ждать: задачи нет (404) либо терпение кончилось. Остальное
 *  терпим — работа идёт на сервере. */
export const pollGaveUp = (failure: AppFailure, failures: number): boolean =>
  failure.status === 404 || failures >= POLL_MAX_FAILURES;

/** Отказы старта, которые повтором не лечатся: нет конвертера, нет библиотеки,
 *  занят порт, не хватает памяти. */
export const START_FATAL_CODES = [
  'CONVERTER_NOT_INSTALLED',
  'CONVERTER_DEPENDENCY_MISSING',
  'CONVERTER_LIBRARY_MISSING',
  'CONVERTER_ACCESS_DENIED',
  'CONVERTER_PORT_IN_USE',
  'CONVERTER_OUT_OF_MEMORY',
  'CONVERTER_FILE_MISSING',
];

export const startRetryPointless = (code: string | undefined): boolean =>
  START_FATAL_CODES.includes(code || '');

/** Отказ задачи словами для юриста. INTERRUPTED объясняем сами: сервер
 *  подсказки не даёт, а перезапуск конвертера лечится повтором. */
export function jobFailure(status: ConvertJobStatus): AppFailure {
  return {
    userMessage: status.error || 'Ошибка конвертации',
    hint:
      status.error_hint ||
      (status.error_code === 'INTERRUPTED'
        ? 'Конвертер перезапускался во время работы. Нажмите «Повторить».'
        : undefined),
    code: status.error_code || undefined,
    kind: 'converter',
  };
}
