// Кнопки «Выбрать все» и «Снять все» для окна актов и правило доступности
// акта. Правило одно: окна принятия и промежуточных спрашивают его про каждую
// галку, иначе юрист включит акт, которого в шаблонах нет.
import React from 'react';
import { Box, Button } from '@mui/material';
import type { ApplicationKind, SelectedAct } from '@entities/act';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import { COLLATERAL_NO_DUTY_ID, collateralNoDutyAvailable } from '../lib/intermediateActs';
import { initiationFinalActs } from '../lib/finalActs';

/** Залоговый акт «Б/Д нет ГП» есть только у РТК и не бывает у ФНС; обычный
 *  «Б/Д нет ГП» у ФНС тоже не бывает — госпошлины у неё нет. */
export const actUnavailable = (
  act: SelectedAct,
  applicationKind: ApplicationKind,
  fnsCreditor: boolean,
): boolean =>
  (act.id === COLLATERAL_NO_DUTY_ID &&
    (!collateralNoDutyAvailable(applicationKind) || fnsCreditor)) ||
  (act.id === 'acceptance_no_motion_no_duty' && fnsCreditor);

interface Props {
  category: SelectedAct['category'];
  label: string;
  selectedActs: SelectedAct[];
  setActSelections: (ids: string[], selected: boolean) => void;
  applicationKind: ApplicationKind;
  entityType: EntityType | null;
  debtorStatus: DebtorStatus | null;
  fnsCreditor: boolean;
  shortText: boolean;
  setShortText: (v: boolean) => void;
}

export const ActBulkButtons: React.FC<Props> = ({
  category,
  label,
  selectedActs,
  setActSelections,
  applicationKind,
  entityType,
  debtorStatus,
  fnsCreditor,
  shortText,
  setShortText,
}) => {
  const acts = selectedActs.filter((act) => act.category === category);
  const available = acts.filter(
    (act) =>
      !actUnavailable(act, applicationKind, fnsCreditor) &&
      (category !== 'final' ||
        (applicationKind === 'rtk'
          ? act.id === 'final_rtk_inclusion'
          : initiationFinalActs(entityType, debtorStatus).includes(act.id))),
  );
  const select = (checked: boolean) => {
    setActSelections(
      (checked ? available : acts).map((act) => act.id),
      checked,
    );
    if (category === 'final' && applicationKind === 'rtk') setShortText(checked);
  };
  const allSelected =
    available.length > 0 &&
    available.every(
      (act) => act.selected && (act.id !== 'final_rtk_inclusion' || !!act.rtkVariant),
    ) &&
    (category !== 'final' || applicationKind !== 'rtk' || shortText);
  const noneSelected =
    !acts.some((act) => act.selected) &&
    (category !== 'final' || applicationKind !== 'rtk' || !shortText);

  return (
    <Box
      role="group"
      aria-label={`Выбор актов: ${label}`}
      sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 2 }}
    >
      <Button
        size="small"
        onClick={() => select(true)}
        disabled={allSelected || available.length === 0}
      >
        Выбрать все
      </Button>
      <Button size="small" onClick={() => select(false)} disabled={noneSelected}>
        Снять все
      </Button>
    </Box>
  );
};
