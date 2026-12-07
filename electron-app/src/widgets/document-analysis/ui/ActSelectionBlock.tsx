// Выбор судебных актов: вид заявления, статус лица, состав залога и галки
// актов. Блок стоит выше полей — от него зависит, что вообще попадёт в акт.
import React from 'react';
import { Grid } from '@mui/material';
import { SectionBoundary } from '@shared/components';
import { ActSelectionSection, memoFields, type AnalysisFormApi } from '@features/analysis';

// Блок выбора актов полей не читает: правка поля его не касается.
const ActSelection = memoFields(ActSelectionSection);

interface Props {
  form: AnalysisFormApi;
  /** Якорь для прокрутки: предупреждение о залоге показывается здесь, а кнопка
   *  «Продолжить» — внизу страницы. */
  anchor: React.Ref<HTMLDivElement>;
}

export const ActSelectionBlock: React.FC<Props> = ({ form, anchor }) => {
  const { acts, data } = form;
  return (
    <Grid item xs={12} ref={anchor}>
      <SectionBoundary name="Выбор актов">
        <ActSelection
          entityType={acts.entityType}
          setEntityType={form.setEntityType}
          collateralOption={acts.collateralOption}
          collateralKinds={acts.collateralKinds}
          toggleCollateralKind={form.toggleCollateralKind}
          selectNoCollateral={form.selectNoCollateral}
          collateralNotice={form.notices.collateral}
          dismissCollateralNotice={form.dismissCollateralNotice}
          applicationKind={acts.applicationKind}
          setApplicationKind={form.setApplicationKind}
          selfBankruptcy={acts.selfBankruptcy}
          setSelfBankruptcy={form.setSelfBankruptcy}
          debtorStatus={acts.debtorStatus}
          setDebtorStatus={form.setDebtorStatus}
          selectedActs={acts.selectedActs}
          toggleActSelection={form.toggleActSelection}
          setActSelections={form.setActSelections}
          fnsCreditor={form.fnsCreditor}
          updateActAdditionalFields={form.updateActAdditionalFields}
          updateActRtkVariant={form.updateActRtkVariant}
          introducedProcedure={form.introducedProcedure}
          recommendationsApplied={acts.recommendationsApplied}
          recommendedActs={data?.recommendedActs}
          shortText={acts.shortText}
          setShortText={form.setShortText}
        />
      </SectionBoundary>
    </Grid>
  );
};
