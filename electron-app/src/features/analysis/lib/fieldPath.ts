/**
 * Разбор ключа поля формы: `debtors[0].address` → список, номер, поле.
 *
 * Тот же формат, что у fieldQuality и fieldIssues на бэкенде. Держим его в
 * одном месте: ключ без разбора молча не попадает никуда, и ошибка в нём
 * выглядит как «подсказка не появилась», а не как ошибка.
 */

export interface FieldPath {
  list: string;
  index: number;
  sub: string;
}

const ENTRY_RE = /^(\w+)\[(\d+)\]\.(\w+)$/;

/** Путь внутри списка или null, если ключ плоский (`courtName`). */
export function parseFieldKey(field: string): FieldPath | null {
  const found = ENTRY_RE.exec(field || '');
  if (!found) return null;
  return { list: found[1] ?? '', index: Number(found[2]), sub: found[3] ?? '' };
}
