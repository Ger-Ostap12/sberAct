import { Bank } from '../constants/banks';

/**
 * Приводит ответ `/banks` к записям, с которыми форма работать умеет.
 *
 * Реестр приходит извне, и одна неполная запись (нет `aliases`, нет `display`)
 * раньше уносила весь список кредиторов: сопоставление падало на `undefined`.
 * Негодная запись выбрасывается, остальной реестр продолжает работать.
 */
export function normalizeBanks(list: unknown): { banks: Bank[]; dropped: number } {
  if (!Array.isArray(list)) return { banks: [], dropped: 0 };
  const banks: Bank[] = [];
  let dropped = 0;
  for (const item of list) {
    const record = item as Partial<Bank> | null;
    if (!record || typeof record.display !== 'string' || !record.display.trim()) {
      dropped += 1;
      continue;
    }
    const aliases = Array.isArray(record.aliases)
      ? record.aliases.filter((alias): alias is string => typeof alias === 'string')
      : [];
    banks.push({
      display: record.display,
      inn: typeof record.inn === 'string' ? record.inn : '',
      ogrn: typeof record.ogrn === 'string' ? record.ogrn : '',
      address: typeof record.address === 'string' ? record.address : '',
      aliases,
    });
  }
  return { banks, dropped };
}

/**
 * Распознаёт банк по названию кредитора среди переданного списка (с бэкенда) →
 * возвращает `display` (ключ для выпадающего списка) или null. Логика прежняя:
 * точное совпадение по display, затем поиск по алиасам как подстроке (регистр
 * игнорируется).
 */
export const matchBankKey = (name: string | undefined, banks: Bank[]): string | null => {
  if (!name) return null;
  const exact = banks.find((b) => b.display === name);
  if (exact) return exact.display;
  const low = name.toLowerCase();
  for (const bank of banks) {
    if (bank.aliases?.some((alias) => low.includes(alias))) return bank.display;
  }
  return null;
};

/** Значение пункта «ФНС» в выпадающем списке кредитора (не банк, отдельная категория). */
export const FNS_CREDITOR_KEY = 'ФНС';

/**
 * Кредитор — налоговый орган (ФНС/ИФНС/УФНС/налоговая служба). Нужно, чтобы селектор
 * кредитора показывал «ФНС», а не «Другой кредитор», когда анализ распознал налоговый
 * орган (напр. «ФНС России в лице Межрайонной ИФНС России № 13 по Ростовской области»).
 */
export const isFnsCreditor = (name: string | undefined): boolean =>
  !!name && (/фнс/i.test(name) || /налогов/i.test(name));
