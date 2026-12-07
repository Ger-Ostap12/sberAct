// Какие даты показывать в окне акта. Набор зависит от самого акта: у «Б/Д»
// нет направления и поступления, зато есть срок оставления без движения.
import type { SelectedAct } from '@entities/act';

export type DateFieldKey =
  | 'date'
  | 'courtSubmissionDate24'
  | 'applicationReceiptDate23'
  | 'objectionsDeadline18'
  | 'considerationDeadline19'
  | 'withoutMovementDeadline20'
  | 'courtHearingDateTime99';

export const DATE_FIELD_LABELS: Record<DateFieldKey, string> = {
  date: 'Дата принятия определения',
  courtSubmissionDate24: 'Дата направления в суд',
  applicationReceiptDate23: 'Дата поступления заявления в суд (согласно штампу)',
  objectionsDeadline18: 'Установка срока на предоставление возражений',
  considerationDeadline19: 'На рассмотрение заявления в срок',
  withoutMovementDeadline20: 'Срок для оставления без движения',
  courtHearingDateTime99: 'Дата и время судебного заседания',
};

export function dateFieldsForAct(act: SelectedAct): DateFieldKey[] {
  const keys: DateFieldKey[] = ['date'];
  const промежуточный = act.category === 'intermediate';
  const безДвижения = act.name?.includes('Б/Д') || act.id?.includes('no_motion');

  if (!промежуточный && !безДвижения) {
    keys.push('courtSubmissionDate24', 'applicationReceiptDate23');
  }
  // Возражения, рассмотрение и заседание есть у принятия и принятия после Б/Д.
  if (act.id === 'acceptance_definition' || act.id === 'acceptance_after_no_motion') {
    keys.push('objectionsDeadline18', 'considerationDeadline19', 'courtHearingDateTime99');
  }
  if (безДвижения) keys.push('withoutMovementDeadline20');

  return Array.from(new Set(keys));
}

/** Значение datetime-local приходит как «YYYY-MM-DDTHH:mm». */
export const formatMaybeDateTime = (value: string): string =>
  !value || value === 'Не указано' ? value : value.replace('T', ' ');

/** Выбранные акты лежат в полях строкой JSON: форма кладёт их туда перед
 *  переходом к генерации. Битую строку считаем пустым выбором. */
export function parseSelectedActs(raw: unknown): SelectedAct[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(Boolean) as SelectedAct[];
  } catch {
    return [];
  }
}
