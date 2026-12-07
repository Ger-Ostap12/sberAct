// Выбор актов, статус должника и вид заявления. Правила живут здесь, а не в
// обработчиках формы: их проверяют без рендера.
import type { ApplicationKind, SelectedAct } from '@entities/act';
import type { CollateralOption, MortgageKind } from '@entities/collateral';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import {
  defaultRtkVariant,
  initiationFinalActs,
  rtkVariantsForEntity,
  type IntroducedProcedure,
} from '../lib/finalActs';
import {
  anyKind,
  kindsFromCollaterals,
  NO_COLLATERAL,
  type CollateralKinds,
} from '../lib/collateralSync';
import {
  COLLATERAL_NO_DUTY_ID,
  collateralNoDutyAvailable,
  SIMPLIFIED_ACT_IDS,
  simplifiedActsSelected,
} from '../lib/intermediateActs';
import type { Collateral } from '@entities/collateral';

export interface ActsState {
  entityType: EntityType | null;
  collateralOption: CollateralOption | null;
  collateralKinds: CollateralKinds;
  selectedActs: SelectedAct[];
  recommendationsApplied: boolean;
  debtorStatus: DebtorStatus | null;
  applicationKind: ApplicationKind;
  selfBankruptcy: boolean;
  shortText: boolean;
  mortgageKind: MortgageKind;
}

export const НАЧАЛЬНЫЕ_АКТЫ: ActsState = {
  entityType: null,
  collateralOption: null,
  collateralKinds: NO_COLLATERAL,
  selectedActs: [],
  recommendationsApplied: false,
  debtorStatus: null,
  applicationKind: 'initiation',
  selfBankruptcy: false,
  shortText: true,
  mortgageKind: 'civil',
};

type ВидРТК = NonNullable<SelectedAct['rtkVariant']>;

export type ActsAction =
  | { type: 'entityType/set'; value: EntityType | null }
  | { type: 'collateralOption/set'; value: CollateralOption | null }
  | { type: 'collateralKinds/set'; value: CollateralKinds }
  | { type: 'collateralKinds/toggle'; kind: keyof CollateralKinds; checked: boolean }
  | { type: 'acts/set'; value: SelectedAct[] }
  | { type: 'acts/toggle'; actId: string }
  | {
      type: 'acts/bulk';
      ids: string[];
      selected: boolean;
      introducedProcedure?: IntroducedProcedure | null | undefined;
    }
  | {
      type: 'acts/additionalField';
      actId: string;
      field: 'reason' | 'forParties' | 'courtRequests';
      value: string;
    }
  | { type: 'acts/rtkVariant'; actId: string; variant: ВидРТК }
  | { type: 'recommendations/applied'; value: boolean }
  | { type: 'debtorStatus/set'; value: DebtorStatus | null }
  | { type: 'applicationKind/set'; value: ApplicationKind }
  | { type: 'selfBankruptcy/set'; value: boolean }
  | { type: 'shortText/set'; value: boolean }
  | { type: 'mortgageKind/set'; value: MortgageKind }
  // Правила, которые раньше жили в эффектах формы.
  | { type: 'acts/syncFinal'; introducedProcedure?: IntroducedProcedure | null | undefined }
  | { type: 'acts/syncCollateralAct' }
  | { type: 'acts/syncDuty'; fnsCreditor: boolean }
  | { type: 'acts/syncSimplified' }
  | { type: 'collateralOption/sync' }
  | { type: 'collateralKinds/fromCards'; collaterals: Collateral[]; fnsCreditor: boolean }
  | { type: 'debtorStatus/validate' };

export function actsReducer(состояние: ActsState, действие: ActsAction): ActsState {
  switch (действие.type) {
    case 'entityType/set':
      return { ...состояние, entityType: действие.value };

    case 'collateralOption/set':
      return { ...состояние, collateralOption: действие.value };

    case 'collateralKinds/set':
      return { ...состояние, collateralKinds: действие.value };

    case 'collateralKinds/toggle':
      return {
        ...состояние,
        collateralKinds: {
          ...состояние.collateralKinds,
          [действие.kind]: действие.checked,
        },
      };

    case 'acts/set':
      return { ...состояние, selectedActs: действие.value };

    case 'acts/toggle':
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.id === действие.actId ? { ...акт, selected: !акт.selected } : акт,
        ),
      };

    case 'acts/bulk': {
      const { ids, selected, introducedProcedure } = действие;
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) => {
          if (!ids.includes(акт.id)) return акт;
          // Включение ВКЛ в РТК требует вида процедуры: без него акт выбран, но
          // печатать его нечем.
          if (акт.id === 'final_rtk_inclusion' && selected) {
            const виды = rtkVariantsForEntity(состояние.entityType);
            const вид =
              акт.rtkVariant && виды.includes(акт.rtkVariant)
                ? акт.rtkVariant
                : defaultRtkVariant(introducedProcedure, состояние.entityType) || виды[0];
            return { ...акт, selected, rtkVariant: вид };
          }
          return { ...акт, selected };
        }),
      };
    }

    case 'acts/additionalField':
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.id === действие.actId
            ? {
                ...акт,
                additionalFields: { ...акт.additionalFields, [действие.field]: действие.value },
              }
            : акт,
        ),
      };

    case 'acts/rtkVariant':
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.id === действие.actId
            ? { ...акт, selected: true, rtkVariant: действие.variant }
            : акт,
        ),
      };

    case 'recommendations/applied':
      return { ...состояние, recommendationsApplied: действие.value };

    case 'debtorStatus/set':
      return { ...состояние, debtorStatus: действие.value };

    case 'applicationKind/set':
      // Самобанкротство — подвид инициирования: при переходе в РТК снимается.
      return {
        ...состояние,
        applicationKind: действие.value,
        selfBankruptcy: действие.value === 'rtk' ? false : состояние.selfBankruptcy,
      };

    case 'selfBankruptcy/set':
      return { ...состояние, selfBankruptcy: действие.value };

    case 'shortText/set':
      return { ...состояние, shortText: действие.value };

    case 'mortgageKind/set':
      return { ...состояние, mortgageKind: действие.value };

    case 'acts/syncFinal': {
      // Включение в РТК оставляет один финальный акт, инициирование — набор по
      // типу лица и статусу должника.
      if (состояние.applicationKind === 'rtk') {
        const вид = defaultRtkVariant(действие.introducedProcedure, состояние.entityType);
        return {
          ...состояние,
          selectedActs: состояние.selectedActs.map((акт) => {
            if (акт.category !== 'final') return акт;
            if (акт.id !== 'final_rtk_inclusion') return { ...акт, selected: false };
            const прежний = акт.rtkVariant;
            const годится = прежний && rtkVariantsForEntity(состояние.entityType).includes(прежний);
            return { ...акт, selected: true, rtkVariant: годится ? прежний : вид || undefined };
          }),
        };
      }
      const отмечаем = initiationFinalActs(состояние.entityType, состояние.debtorStatus);
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.category === 'final' ? { ...акт, selected: отмечаем.includes(акт.id) } : акт,
        ),
      };
    }

    case 'acts/syncCollateralAct': {
      const доступен = collateralNoDutyAvailable(состояние.applicationKind);
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.id === COLLATERAL_NO_DUTY_ID
            ? { ...акт, selected: доступен && anyKind(состояние.collateralKinds) }
            : акт,
        ),
      };
    }

    case 'acts/syncDuty':
      // У ФНС госпошлины не бывает: акта «Б/Д нет ГП» для неё нет в шаблонах.
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          акт.id === 'acceptance_no_motion_no_duty'
            ? { ...акт, selected: !действие.fnsCreditor }
            : акт,
        ),
      };

    case 'acts/syncSimplified':
      return {
        ...состояние,
        selectedActs: состояние.selectedActs.map((акт) =>
          SIMPLIFIED_ACT_IDS.includes(акт.id)
            ? { ...акт, selected: simplifiedActsSelected(состояние.applicationKind) }
            : акт,
        ),
      };

    case 'collateralOption/sync': {
      // Сводим виды залога к одному значению для генерации.
      const { realEstate, auto, other } = состояние.collateralKinds;
      const значение: CollateralOption =
        !realEstate && !auto && !other
          ? 'no_collateral'
          : auto && !realEstate && !other
            ? 'collateral_auto'
            : 'collateral';
      return { ...состояние, collateralOption: значение };
    }

    case 'collateralKinds/fromCards':
      // Карточки залога — источник истины для галок. У ФНС залога не бывает.
      return {
        ...состояние,
        collateralKinds: действие.fnsCreditor
          ? NO_COLLATERAL
          : kindsFromCollaterals(действие.collaterals),
      };

    case 'debtorStatus/validate': {
      // Умерший бывает только у физлица, отсутствующий и ликвидируемый — у ЮЛ.
      const { debtorStatus, entityType } = состояние;
      if (!debtorStatus) return состояние;
      const несовместим =
        (debtorStatus === 'deceased' && entityType !== 'individual') ||
        ((debtorStatus === 'absent' || debtorStatus === 'liquidation') && entityType !== 'legal');
      return несовместим ? { ...состояние, debtorStatus: null } : состояние;
    }
  }
}
