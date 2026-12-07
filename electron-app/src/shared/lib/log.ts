// Журнал окна. Единственный способ что-то записать из рендера: запись уходит
// в общий журнал приложения (канал `diagnostics:record`), а не в консоль,
// которой на машине юриста не достать.
//
// ПДн вычищаются в `appendEvent` (`redact`) до записи и до отправки в main:
// журнал правок 7.13 — ИНОЕ, он содержит ПДн намеренно и сюда не попадает.
import { appendEvent, recordFailure } from './diagnostics';
import type { AppFailure } from '@shared/api';

function write(level: 'info' | 'warning', message: string, operation?: string): void {
  appendEvent({
    time: new Date().toISOString(),
    component: 'interface',
    level,
    message,
    operation,
  });
}

export const log = {
  info: (message: string, operation?: string) => write('info', message, operation),
  warn: (message: string, operation?: string) => write('warning', message, operation),
  /**
   * Отказ: в журнал уходит разобранная причина с номером сбоя, который тот же
   * номер даёт экрану. Возвращает разобранный отказ — его можно показать.
   */
  failure: (error: unknown, operation: string): AppFailure => recordFailure(error, operation),
};
