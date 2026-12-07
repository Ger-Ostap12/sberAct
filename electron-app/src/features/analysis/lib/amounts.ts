// Суммы в полях финансов: ввод, разбор и показ. Разбор один на все раскладки —
// ФНС и военная ипотека считали одно и то же двумя копиями.
import { toInputDate } from '@shared/lib';

/** Оставляет только цифры, точку и запятую (сырое значение суммы). */
export const rawAmount = (value: string): string => value.replace(/[^\d.,]/g, '').replace(',', '.');

/** Строка суммы или ставки в число: пробелы, неразрывные пробелы, запятая, знак. */
export const parseAmount = (value?: string): number =>
  parseFloat((value ?? '').toString().replace(/\s/g, '').replace(',', '.')) || 0;

export const formatAmount = (n: number): string =>
  n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Дни просрочки — разница дат периода. 0, если даты пусты или перевёрнуты. */
export function overdueDays(fromStr?: string, toStr?: string): number {
  const fromIso = toInputDate(fromStr);
  const toIso = toInputDate(toStr);
  if (!fromIso || !toIso) return 0;
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  return Math.round((to - from) / 86400000);
}

// Стандартная база начисления процентов — 365 дней в году.
export const DAYS_IN_YEAR = 365;
