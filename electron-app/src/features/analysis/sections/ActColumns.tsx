// Три окна актов: принятие, промежуточные, финальные. Галки живут в окнах,
// правила доступности и групповой выбор — в `actBulk`: их проверяют отдельно.
import React from 'react';
import { Grid } from '@mui/material';
import type { ApplicationKind, RecommendedActs, SelectedAct } from '@entities/act';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import type { IntroducedProcedure, RtkVariant } from '../lib/finalActs';
import ActColumnAcceptance from './ActColumnAcceptance';
import ActColumnFinal from './ActColumnFinal';
import ActColumnIntermediate from './ActColumnIntermediate';

interface Props {
  selectedActs: SelectedAct[];
  toggleActSelection: (actId: string) => void;
  setActSelections: (ids: string[], selected: boolean) => void;
  applicationKind: ApplicationKind;
  entityType: EntityType | null;
  debtorStatus: DebtorStatus | null;
  fnsCreditor: boolean;
  updateActRtkVariant: (actId: string, variant: RtkVariant) => void;
  /** Процедура, введённая судом: по ней подставляется вид акта ВКЛ в РТК. */
  introducedProcedure?: IntroducedProcedure | undefined;
  recommendationsApplied: boolean;
  recommendedActs?: RecommendedActs | undefined;
  /** Чекбокс «Резолютивная часть»: доп. генерация резолютивки процедуры. */
  shortText: boolean;
  setShortText: (v: boolean) => void;
}

const ActColumns: React.FC<Props> = (props) => {
  const общие = {
    selectedActs: props.selectedActs,
    toggleActSelection: props.toggleActSelection,
    setActSelections: props.setActSelections,
    applicationKind: props.applicationKind,
    entityType: props.entityType,
    debtorStatus: props.debtorStatus,
    fnsCreditor: props.fnsCreditor,
    shortText: props.shortText,
    setShortText: props.setShortText,
  };

  return (
    <Grid container spacing={2}>
      <ActColumnAcceptance {...общие} />
      <ActColumnIntermediate {...общие} />
      <ActColumnFinal
        {...общие}
        updateActRtkVariant={props.updateActRtkVariant}
        introducedProcedure={props.introducedProcedure}
        recommendationsApplied={props.recommendationsApplied}
        recommendedActs={props.recommendedActs}
      />
    </Grid>
  );
};

export default ActColumns;
