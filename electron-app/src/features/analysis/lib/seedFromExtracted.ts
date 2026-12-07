// Засев формы данными разбора: списки сторон, залога и обязательств плюс
// плоские поля. Функции чистые — одни и те же данные дают одну и ту же форму,
// и правила засева проверяются без рендера.
import type {
  Collateral,
  CollateralType,
  MortgageKind,
  MortgageProperty,
} from '@entities/collateral';
import type { Creditor } from '@entities/creditor';
import type { Debtor, Heir } from '@entities/debtor';
import type { ExtractedData } from '@entities/document';
import type { Obligation } from '@entities/obligation';
import type { PartyLite, ThirdParty } from '@entities/party';
import { extractCollateralData } from '@shared/lib';
import type { Fields } from '../model/fieldsReducer';
import { seedFields } from './seedFields';

const случайныйId = (префикс: string, индекс?: number): string =>
  `${префикс}-${Date.now()}${индекс === undefined ? '' : `-${индекс}`}-${Math.random()
    .toString(36)
    .slice(2)}`;

/** Вид залога по описанию: бэкенд вид не всегда называет, а карточка без вида
 *  показывает юристу не те поля. */
export const detectCollateralType = (описание: string): CollateralType => {
  const текст = описание.toLowerCase();
  if (
    текст.includes('автомобил') ||
    текст.includes('vin') ||
    текст.includes('марка') ||
    текст.includes('модель')
  ) {
    return 'auto';
  }
  if (
    текст.includes('недвижим') ||
    текст.includes('квартир') ||
    текст.includes('дом') ||
    текст.includes('земел') ||
    текст.includes('кадастр')
  ) {
    return 'real_estate';
  }
  return 'other';
};

export function seedCollaterals(data: ExtractedData): Collateral[] {
  const имеющиеся = data.collaterals;
  if (имеющиеся && имеющиеся.length > 0) {
    return имеющиеся.map((залог, idx) => {
      const описание = String(
        (залог as unknown as Record<string, unknown>).description || залог.otherDescription || '',
      );
      if (!описание.trim()) return { ...залог, id: залог.id || `collateral-${idx}` };

      const извлечённое = extractCollateralData(описание);
      const вид = (залог.collateralType || detectCollateralType(описание)) as CollateralType;
      const иное = вид === 'other';
      return {
        ...залог,
        id: залог.id || `collateral-${idx}`,
        collateralType: вид,
        // Наименование — из бэкенда (вид объекта). Для «иное» оставляем пустым.
        objectName: залог.objectName || '',
        // Описание показываем только для «иное»; у недвижимости и авто его нет.
        otherDescription: иное ? залог.otherDescription || описание : '',
        // Адрес и кадастр: приоритет данным бэкенда (полные), затем извлечение.
        address: залог.address || извлечённое.address || '',
        cadastralNumber: залог.cadastralNumber || извлечённое.cadastralNumber || '',
      };
    });
  }

  // Запасной путь для форм, где бэкенд не разбил залог на предметы: одна
  // карточка из плоского описания.
  const описание = data.fields?.mortgageCollateralDescription1221;
  if (!описание) return [];

  const вид = detectCollateralType(описание);
  const извлечённое = extractCollateralData(описание);
  return [
    {
      id: случайныйId('collateral'),
      collateralType: вид,
      objectName: вид !== 'other' ? описание.slice(0, 200) : '',
      collateralValue: '',
      cadastralNumber: извлечённое.cadastralNumber || '',
      address: извлечённое.address || '',
      vin: '',
      brandModel: '',
      otherDescription: описание,
    },
  ];
}

export function seedThirdParties(data: ExtractedData): ThirdParty[] {
  if (data.thirdParties && data.thirdParties.length > 0) {
    return data.thirdParties.map((tp, i) => ({ ...tp, id: tp.id || случайныйId('thirdParty', i) }));
  }
  // Старый формат: третье лицо лежало в плоских полях.
  const поля = data.fields;
  if (!поля?.thirdPartyName) return [];
  return [
    {
      id: случайныйId('thirdParty'),
      name: поля.thirdPartyName || '',
      birthDate: поля.thirdPartyBirthDate || '',
      address: поля.thirdPartyAddress || '',
      inn: поля.thirdPartyInn || '',
      snils: поля.thirdPartySnils || '',
    },
  ];
}

export function seedDebtors(data: ExtractedData): Debtor[] {
  if (data.debtors && data.debtors.length > 0) {
    return data.debtors.map((d, i) => ({ ...d, id: d.id || случайныйId('debtor', i) }));
  }
  const поля = data.fields || {};
  return [
    {
      id: случайныйId('debtor'),
      name: поля.applicantName || поля.debtorName || '',
      address: поля.applicantAddress || '',
      inn: поля.inn || поля.companyInn || '',
      ogrn: поля.ogrn || '',
      ogrnip: поля.ogrnip || '',
      birthDate: поля.birthDate || '',
      birthPlace: поля.birthPlace || '',
      snils: поля.snils || '',
    },
  ];
}

/** В банкротстве должник один. Разбор дал больше — берём первого и говорим
 *  юристу: иначе лишние лица молча уехали бы в акт. */
export function limitDebtors(
  debtors: Debtor[],
  isMortgage: boolean,
): { debtors: Debtor[]; notice: string | null } {
  if (isMortgage || debtors.length <= 1) return { debtors, notice: null };
  const лишние = debtors
    .slice(1)
    .map((d) => d.name)
    .filter(Boolean);
  return {
    debtors: debtors.slice(0, 1),
    notice:
      `Разбор нашёл ${debtors.length} должников, а в банкротстве должник один. ` +
      `Оставлен первый: ${debtors[0]?.name || 'без имени'}. ` +
      (лишние.length ? `Не показаны: ${лишние.join(', ')}.` : ''),
  };
}

/** Наследники приходят без id (как третьи лица): без своих ключи карточек и
 *  правка по индексу поедут. */
export const seedHeirs = (data: ExtractedData): Heir[] =>
  (data.heirs || []).map((h, i) => ({ ...h, id: h.id || случайныйId('heir', i) }));

export function seedMortgageProperties(data: ExtractedData): MortgageProperty[] {
  const сБэкенда = data.mortgageProperties;
  if (Array.isArray(сБэкенда) && сБэкенда.length > 0) {
    return сБэкенда.map((p, i) => ({
      id: p.id || `mortgageProperty-${i}-${Math.random().toString(36).slice(2)}`,
      description: p.description || '',
      area: p.area || '',
      cadastralNumber: p.cadastralNumber || '',
      address: p.address || '',
      value: p.value || '',
      startingPrice: p.startingPrice || '',
      appraisalReport: p.appraisalReport || '',
      egrnRecord: p.egrnRecord || '',
      egrnRecordDate: p.egrnRecordDate || '',
      npcStrategy: p.npcStrategy || '',
      dduContract: p.dduContract || '',
      dduDate: p.dduDate || '',
    }));
  }
  // Массива нет (нестандартный формат) — один объект из плоских полей, чтобы
  // карточка была видна. Пустой массив с бэкенда плоские поля НЕ подхватывает:
  // бэкенд уже сказал, что предметов нет.
  const поля: Record<string, string | undefined> = Array.isArray(сБэкенда) ? {} : data.fields || {};
  return [
    {
      id: случайныйId('mortgageProperty'),
      description: поля.mortgageCollateralDescription1221 || '',
      cadastralNumber: поля.mortgageCadastralNumber || '',
      address: поля.mortgagePropertyAddress || '',
      value: поля.mortgageCollateralValue1224 || '',
      startingPrice: поля.mortgageStartingPrice1225 || '',
      appraisalReport: поля.mortgageAppraisalReport1223 || '',
    },
  ];
}

/** Ипотека: период взыскания извлекается в плоские поля [120]/[121], а объект
 *  обязательства их не несёт — сеем в единственное обязательство. */
export function seedObligations(data: ExtractedData, isMortgage: boolean): Obligation[] {
  const поля = data.fields || {};
  return (data.obligations || []).map((o, i) =>
    isMortgage && i === 0
      ? {
          ...o,
          collectionPeriodFrom: o.collectionPeriodFrom || поля.mortgagePeriodStart120 || '',
          collectionPeriodTo: o.collectionPeriodTo || поля.mortgagePeriodEnd121 || '',
        }
      : o,
  );
}

/** Кредиторы приходят списком из шапки самобанкрота. Разбор собирает всех, но
 *  суд называет одного заявленного — юристу показываем первого. */
export const seedCreditors = (data: ExtractedData): Creditor[] =>
  (data.creditors || [])
    .slice(0, 1)
    .map((c, i) => ({ ...c, id: c.id || случайныйId('creditor', i) }));

export interface SeededForm {
  data: ExtractedData;
  fields: Fields;
  debtorsNotice: string | null;
  /** Вид ипотеки определил бэкенд; переключатель юрист может переставить. */
  mortgageKind: MortgageKind | undefined;
}

export function seedForm(data: ExtractedData, isMortgage: boolean): SeededForm {
  const { debtors, notice } = limitDebtors(seedDebtors(data), isMortgage);
  // Ипотека: ответчик ← все должники, третье лицо ← третьи лица; созаёмщик и
  // поручитель вводятся вручную (созаёмщик может совпадать с ответчиком,
  // поручитель ≠ третье лицо, бэкенд их не выделяет).
  const созаёмщики: PartyLite[] = [];
  const поручители: PartyLite[] = [];
  return {
    data: {
      ...data,
      obligations: seedObligations(data, isMortgage),
      collaterals: seedCollaterals(data),
      thirdParties: seedThirdParties(data),
      creditors: seedCreditors(data),
      debtors,
      heirs: seedHeirs(data),
      coborrowers: созаёмщики,
      guarantors: поручители,
      mortgageProperties: seedMortgageProperties(data),
    },
    fields: seedFields(data, isMortgage),
    debtorsNotice: notice,
    mortgageKind: isMortgage ? data.mortgageKind : undefined,
  };
}
