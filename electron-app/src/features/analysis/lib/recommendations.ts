// Рекомендации бэкенда: тип лица, залог, статус должника и вид заявления.
// В типе разбора они не описаны (§S.3.8), поэтому читаются аккуратно и один раз.
import type { ApplicationKind } from '@entities/act';
import type { CollateralOption } from '@entities/collateral';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import type { ExtractedData } from '@entities/document';

export interface Recommended {
  entityType?: EntityType;
  collateralOption?: CollateralOption;
  debtorStatus?: DebtorStatus;
  applicationKind?: ApplicationKind;
  selfBankruptcy?: boolean;
}

/** Авто-статус должника: по флагу бэкенда, а для умершего ещё и по процедуре —
 *  процедурный путь остаётся запасным для документов, где детект по тексту
 *  не сработал. */
function статус(data: ExtractedData): DebtorStatus | undefined {
  const поля = data.fields as Record<string, unknown> | undefined;
  const процедура = String(поля?.procedureType || поля?.procedureTypeRaw || '').toLowerCase();
  if (процедура.includes('умер') || процедура === 'deceased') return 'deceased';
  const подсказка = data.debtorStatusHint;
  if (подсказка === 'liquidation' || подсказка === 'absent' || подсказка === 'deceased') {
    return подсказка;
  }
  return undefined;
}

export function readRecommendations(data: ExtractedData): Recommended | null {
  const рекомендации = (data as unknown as Record<string, unknown>).recommendedActs as
    | { entityType?: string; collateralOption?: string; recommendedActIds?: string[] }
    | undefined;
  if (!рекомендации) return null;

  const итог: Recommended = {};
  if (рекомендации.entityType) итог.entityType = рекомендации.entityType as EntityType;
  if (рекомендации.collateralOption) {
    итог.collateralOption = рекомендации.collateralOption as CollateralOption;
  }
  const найденныйСтатус = статус(data);
  if (найденныйСтатус) итог.debtorStatus = найденныйСтатус;

  // Самобанкротство — инициирование с флагом; рекомендация ВКЛ в РТК меняет
  // сам вид заявления.
  if (data.applicationKind === 'self_bankruptcy') {
    итог.applicationKind = 'initiation';
    итог.selfBankruptcy = true;
  } else if (рекомендации.recommendedActIds?.includes('final_rtk_inclusion')) {
    итог.applicationKind = 'rtk';
  }
  return итог;
}
