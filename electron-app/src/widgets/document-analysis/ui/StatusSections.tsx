// Управляющий и сведения по статусу должника. У ФНС «Управляющий» и «Финансы»
// идут встык в левой колонке: построчная сетка оставляет пустоту от высоких
// финансов, поэтому для ФНС колонки собраны вручную.
import React from 'react';
import { Box, Grid } from '@mui/material';
import { SectionBoundary } from '@shared/components';
import {
  AbsentDebtorSection,
  DeceasedSection,
  FinancesSection,
  LiquidationSection,
  ManagerSection,
  PriorCollectionSection,
  memoFields,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';
// Каждая секция мемоизирована по полям, которые читает сама: принятая
// правка перерисовывает только свою секцию.
const Manager = memoFields(ManagerSection);
const Finances = memoFields(FinancesSection);
const PriorCollection = memoFields(PriorCollectionSection);
const Liquidation = memoFields(LiquidationSection);
const AbsentDebtor = memoFields(AbsentDebtorSection);
const Deceased = memoFields(DeceasedSection);

// Пустой список одной константой: подстановка нового массива на каждый рендер
// отменяла мемоизацию секции.
const ПУСТО: never[] = [];

export const StatusSections: React.FC<{ form: AnalysisFormApi }> = ({ form }) => {
  const { fields, data, visible, manager, llm, lists } = form;
  return (
    <>
      {visible.fnsColumns && (
        <Grid item xs={12}>
          <Grid container spacing={3}>
            <Grid item xs={12} md={6}>
              <SectionBoundary name="Управляющий">
                <Manager
                  editedFields={fields}
                  onFieldChange={form.onFieldChange}
                  showSro={manager.showSro}
                  showFio={manager.showFio}
                />
              </SectionBoundary>
              {visible.financesInFnsColumn && (
                <Box sx={{ mt: 3 }}>
                  <SectionBoundary name="Финансы">
                    <Finances
                      editedFields={fields}
                      onFieldChange={form.onFieldChange}
                      financeBreakdown={data?.financeBreakdown}
                      fieldQuality={llm.checks.quality}
                    />
                  </SectionBoundary>
                </Box>
              )}
            </Grid>
            <Grid item xs={12} md={6}>
              <SectionBoundary name="Сведения о взыскании">
                <PriorCollection editedFields={fields} onFieldChange={form.onFieldChange} />
              </SectionBoundary>
            </Grid>
          </Grid>
        </Grid>
      )}

      {visible.manager && (
        <SectionSlot name="Управляющий" md={6}>
          <Manager
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            showSro={manager.showSro}
            showFio={manager.showFio}
          />
        </SectionSlot>
      )}

      {visible.liquidation && (
        <SectionSlot name="Ликвидация" md={6}>
          <Liquidation editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.absentDebtor && (
        <SectionSlot name="Отсутствующий должник" md={6}>
          <AbsentDebtor editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.deceased && (
        <SectionSlot name="Умерший должник" md={6}>
          <Deceased
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            heirs={data?.heirs ?? ПУСТО}
            onHeirUpdate={lists.updateHeir}
            onHeirAdd={lists.addHeir}
            onHeirRemove={lists.removeHeir}
          />
        </SectionSlot>
      )}
    </>
  );
};
