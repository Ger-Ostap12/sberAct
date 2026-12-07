// Списки записей разбора (должники, обязательства, залог и прочие): создание,
// правка и удаление. Чистые функции — проверяются без рендера формы.
import type { Collateral, MortgageProperty } from '@entities/collateral';
import type { Creditor } from '@entities/creditor';
import type { Debtor, Heir } from '@entities/debtor';
import type { ExtractedData } from '@entities/document';
import type { Obligation } from '@entities/obligation';
import type { PartyLite, ThirdParty } from '@entities/party';

/** Новый идентификатор записи: список правится по индексу, но ключи React — по id. */
function новыйId(префикс: string): string {
  return `${префикс}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Пустые записи списков: один список — одна фабрика. */
export const ЗАГОТОВКИ = {
  collaterals: (): Collateral => ({
    id: новыйId('collateral'),
    collateralType: 'real_estate',
    objectName: '',
    collateralValue: '',
    cadastralNumber: '',
    address: '',
    vin: '',
    brandModel: '',
    otherDescription: '',
  }),
  obligations: (): Obligation => ({
    id: новыйId('obligation'),
    contractNumber: '',
    contractDate: '',
    obligationType: '',
  }),
  thirdParties: (): ThirdParty => ({
    id: новыйId('third-party'),
    name: '',
    birthDate: '',
    address: '',
    inn: '',
    ogrn: '',
    snils: '',
  }),
  creditors: (): Creditor => ({
    id: новыйId('creditor'),
    name: '',
    address: '',
    inn: '',
    ogrn: '',
  }),
  mortgageProperties: (): MortgageProperty => ({
    id: новыйId('property'),
    description: '',
    area: '',
    cadastralNumber: '',
    address: '',
    value: '',
    startingPrice: '',
  }),
  coborrowers: (): PartyLite => ({ id: новыйId('coborrower'), name: '', inn: '', address: '' }),
  guarantors: (): PartyLite => ({ id: новыйId('guarantor'), name: '', inn: '', address: '' }),
  heirs: (): Heir => ({ id: новыйId('heir'), name: '', address: '' }),
  debtors: (): Debtor => ({
    id: новыйId('debtor'),
    name: '',
    address: '',
    inn: '',
    ogrn: '',
    ogrnip: '',
    birthDate: '',
    birthPlace: '',
    snils: '',
  }),
} as const;

export type ListKey = keyof typeof ЗАГОТОВКИ;

export type ListAction =
  | { type: 'list/add'; list: ListKey }
  | { type: 'list/patch'; list: ListKey; index: number; patch: Record<string, unknown> }
  | { type: 'list/remove'; list: ListKey; index: number };

type Запись = Record<string, unknown> & { id: string };

function записи(данные: ExtractedData, список: ListKey): Запись[] {
  const значение = (данные as unknown as Record<string, unknown>)[список];
  return Array.isArray(значение) ? (значение as Запись[]) : [];
}

function положить(данные: ExtractedData, список: ListKey, значение: Запись[]): ExtractedData {
  return { ...данные, [список]: значение } as ExtractedData;
}

/**
 * Правка списков разбора. Пустого состояния не создаёт: без разбора править
 * нечего, и действие проходит мимо.
 */
export function listsReducer(
  состояние: ExtractedData | null,
  действие: ListAction,
): ExtractedData | null {
  if (!состояние) return состояние;
  const текущие = записи(состояние, действие.list);

  switch (действие.type) {
    case 'list/add':
      return положить(состояние, действие.list, [
        ...текущие,
        ЗАГОТОВКИ[действие.list]() as unknown as Запись,
      ]);

    case 'list/patch': {
      const прежний = текущие[действие.index];
      // Элемента по индексу может не быть: спред от undefined давал неполную
      // запись — поле есть, остальных нет, и акт печатался с дырой.
      if (!прежний) return состояние;
      const обновлённые = [...текущие];
      обновлённые[действие.index] = { ...прежний, ...действие.patch };
      return положить(состояние, действие.list, обновлённые);
    }

    case 'list/remove': {
      if (!текущие[действие.index]) return состояние;
      return положить(
        состояние,
        действие.list,
        текущие.filter((_, i) => i !== действие.index),
      );
    }
  }
}
