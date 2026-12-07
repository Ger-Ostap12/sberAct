// Выбор судебных актов: сначала что за дело (лицо, вид заявления, статус,
// залог), потом какие акты печатать. Два блока разведены: от первого зависит
// второй, но правила у них разные.
import React from 'react';
import { Card, Typography } from '@mui/material';
import type { ApplicationKind, RecommendedActs, SelectedAct } from '@entities/act';
import type { CollateralOption } from '@entities/collateral';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import type { CollateralKinds } from '../lib/collateralSync';
import type { IntroducedProcedure, RtkVariant } from '../lib/finalActs';
import ActCaseChoices from './ActCaseChoices';
import ActColumns from './ActColumns';

interface ActSelectionSectionProps {
  entityType: EntityType | null;
  setEntityType: (v: EntityType | null) => void;
  /** Сведённый вид залога для генерации — его считает редьюсер по галкам. */
  collateralOption: CollateralOption | null;
  collateralKinds: CollateralKinds;
  /** Галки вида производны от карточек залога — родитель решает, можно ли менять. */
  toggleCollateralKind: (kind: keyof CollateralKinds, checked: boolean) => void;
  selectNoCollateral: () => void;
  collateralNotice: string | null;
  dismissCollateralNotice: () => void;
  /** Вид заявления (ВКЛ в РТК / инициирование) — независимый блок.
   *  'rtk' скрывает поле СРО. */
  applicationKind: ApplicationKind;
  setApplicationKind: (v: ApplicationKind) => void;
  /** Самобанкротство — подвид инициирования, скрывает блок кредитора. */
  selfBankruptcy: boolean;
  setSelfBankruptcy: (v: boolean) => void;
  /** Статус лица (ликвидируемый/отсутствующий ЮЛ, умерший ФЛ) — независимый,
   *  опциональный блок. null = не задан. Совместим с любым видом заявления. */
  debtorStatus: DebtorStatus | null;
  setDebtorStatus: (v: DebtorStatus | null) => void;
  selectedActs: SelectedAct[];
  toggleActSelection: (actId: string) => void;
  setActSelections: (ids: string[], selected: boolean) => void;
  fnsCreditor: boolean;
  /** Больше не используется секцией: поля «Причина»/«Для сторон»/«Запросы суда»
   *  убраны из окон актов. Проп оставлен — родитель по-прежнему им владеет. */
  updateActAdditionalFields?: (
    actId: string,
    field: 'reason' | 'forParties' | 'courtRequests',
    value: string,
  ) => void;
  updateActRtkVariant: (actId: string, variant: RtkVariant) => void;
  /** Процедура, введённая судом: по ней подставляется вид акта ВКЛ в РТК. */
  introducedProcedure?: IntroducedProcedure | undefined;
  recommendationsApplied: boolean;
  recommendedActs?: RecommendedActs | undefined;
  /** Чекбокс «Резолютивная часть»: доп. генерация резолютивки процедуры. */
  shortText: boolean;
  setShortText: (v: boolean) => void;
}

const ActSelectionSection: React.FC<ActSelectionSectionProps> = (props) => (
  <Card sx={{ p: 3 }}>
    <Typography variant="h5" gutterBottom sx={{ mb: 3, color: 'primary.main', fontWeight: 'bold' }}>
      Выбор типа судебного акта
    </Typography>

    <ActCaseChoices
      entityType={props.entityType}
      setEntityType={props.setEntityType}
      applicationKind={props.applicationKind}
      setApplicationKind={props.setApplicationKind}
      selfBankruptcy={props.selfBankruptcy}
      setSelfBankruptcy={props.setSelfBankruptcy}
      debtorStatus={props.debtorStatus}
      setDebtorStatus={props.setDebtorStatus}
      collateralKinds={props.collateralKinds}
      toggleCollateralKind={props.toggleCollateralKind}
      selectNoCollateral={props.selectNoCollateral}
      collateralNotice={props.collateralNotice}
      dismissCollateralNotice={props.dismissCollateralNotice}
      recommendationsApplied={props.recommendationsApplied}
      recommendedActs={props.recommendedActs}
    />

    <ActColumns
      selectedActs={props.selectedActs}
      toggleActSelection={props.toggleActSelection}
      setActSelections={props.setActSelections}
      applicationKind={props.applicationKind}
      entityType={props.entityType}
      debtorStatus={props.debtorStatus}
      fnsCreditor={props.fnsCreditor}
      updateActRtkVariant={props.updateActRtkVariant}
      introducedProcedure={props.introducedProcedure}
      recommendationsApplied={props.recommendationsApplied}
      recommendedActs={props.recommendedActs}
      shortText={props.shortText}
      setShortText={props.setShortText}
    />
  </Card>
);

export default ActSelectionSection;
