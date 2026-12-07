import type { ExtractedData } from '../model';

/**
 * Журнал правок: что разбор дал и что в итоге ушло в акт.
 *
 * Считается при генерации сравнением ДВУХ снимков: разбора (как приехал от
 * бэкенда) и формы на момент генерации. Это единственный способ узнать, где
 * разбор ошибается на практике: тесты меряют корпус, а журнал — живые дела.
 *
 * Пишем только то, что заполняет ПРОГРАММА. Блоки, которые юрист всегда
 * заполняет руками (даты заседания, выбор актов, кнопки), о качестве разбора
 * ничего не говорят и в журнал не идут.
 *
 * Файл содержит персональные данные и живёт только на машине юриста.
 */

export interface JournalRow {
  document?: string | undefined;
  field: string;
  label?: string | undefined;
  parsed?: string | undefined;
  final?: string | undefined;
  source?: string | undefined;
  event?: string | undefined;
}

/** Поля формы, которые юрист заполняет руками: о разборе они не говорят. */
export const MANUAL_FIELDS = new Set([
  'hearingDate',
  'hearingTime',
  'hearingPlace',
  'judgeName',
  'secretaryName',
  'decisionDate',
  'actDate',
]);

/** Списки карточек, которые строит разбор: их сравниваем построчно. */
const LISTS = [
  'debtors',
  'thirdParties',
  'obligations',
  'creditors',
  'mortgageProperties',
  'collaterals',
  'heirs',
] as const;

const норм = (value: unknown): string => {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  return String(value).replace(/\s+/g, ' ').trim();
};

/** Имя поля для человека. По умолчанию — ключ: журнал читают и глазами. */
export type LabelFor = (field: string) => string;

const строка = (
  field: string,
  parsed: unknown,
  final: unknown,
  document?: string,
  labelFor?: LabelFor,
): JournalRow | null => {
  const было = норм(parsed);
  const стало = норм(final);
  if (!было && !стало) return null;
  const label = labelFor ? labelFor(field) : undefined;
  if (было === стало) {
    return { document, field, label, parsed: было, final: стало, source: 'разбор' };
  }
  // Пропуск — отдельное событие: поле осталось пустым, хотя разбор что-то дал.
  const event = стало ? 'правка' : 'очищено';
  return { document, field, label, parsed: было, final: стало, source: 'форма', event };
};

const плоские = (
  parsed: ExtractedData,
  final: ExtractedData,
  document?: string,
  labelFor?: LabelFor,
): JournalRow[] => {
  const было = parsed.fields || {};
  const стало = final.fields || {};
  const ключи = Array.from(new Set([...Object.keys(было), ...Object.keys(стало)]));
  return ключи
    .filter((key) => !MANUAL_FIELDS.has(key))
    .map((key) =>
      строка(
        key,
        (было as Record<string, unknown>)[key],
        (стало as Record<string, unknown>)[key],
        document,
        labelFor,
      ),
    )
    .filter((row): row is JournalRow => !!row);
};

const списки = (
  parsed: ExtractedData,
  final: ExtractedData,
  document?: string,
  labelFor?: LabelFor,
): JournalRow[] => {
  const rows: JournalRow[] = [];
  LISTS.forEach((list) => {
    const было = ((parsed as unknown as Record<string, unknown>)[list] || []) as Record<
      string,
      unknown
    >[];
    const стало = ((final as unknown as Record<string, unknown>)[list] || []) as Record<
      string,
      unknown
    >[];
    const всего = Math.max(было.length, стало.length);
    for (let i = 0; i < всего; i += 1) {
      const a = было[i] || {};
      const b = стало[i] || {};
      const ключи = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
      ключи.forEach((key) => {
        const row = строка(`${list}[${i}].${key}`, a[key], b[key], document, labelFor);
        if (row) rows.push(row);
      });
    }
  });
  return rows;
};

/**
 * Строки журнала по двум снимкам. Совпавшие поля тоже пишем: без них нельзя
 * посчитать долю правок, а она и есть мера качества разбора.
 */
export function buildJournalRows(
  parsed?: ExtractedData | null,
  final?: ExtractedData | null,
  document?: string,
  labelFor?: LabelFor,
): JournalRow[] {
  if (!parsed || !final) return [];
  return [
    ...плоские(parsed, final, document, labelFor),
    ...списки(parsed, final, document, labelFor),
  ];
}

/** Событие пометки: показана, принята, закрыта без правки. */
export function markEvent(
  field: string,
  event: 'показана' | 'принята' | 'закрыта',
  parsed?: string,
  value?: string,
  document?: string,
  labelFor?: LabelFor,
): JournalRow {
  return {
    document,
    field,
    label: labelFor ? labelFor(field) : undefined,
    parsed,
    final: value,
    source: 'проверка',
    event,
  };
}
