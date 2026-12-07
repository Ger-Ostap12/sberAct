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
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';

export const StatusSections: React.FC<{ form: AnalysisFormApi }> = ({ form }) => {
  const { fields, data, visible, manager, llm, lists } = form;
  return (
    <>
      {visible.fnsColumns && (
        <Grid item xs={12}>
          <Grid container spacing={3}>
            <Grid item xs={12} md={6}>
              <SectionBoundary name="Управляющий">
                <ManagerSection
                  editedFields={fields}
                  onFieldChange={form.onFieldChange}
                  showSro={manager.showSro}
                  showFio={manager.showFio}
                />
              </SectionBoundary>
              {visible.financesInFnsColumn && (
                <Box sx={{ mt: 3 }}>
                  <SectionBoundary name="Финансы">
                    <FinancesSection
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
                <PriorCollectionSection editedFields={fields} onFieldChange={form.onFieldChange} />
              </SectionBoundary>
            </Grid>
          </Grid>
        </Grid>
      )}

      {visible.manager && (
        <SectionSlot name="Управляющий" md={6}>
          <ManagerSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            showSro={manager.showSro}
            showFio={manager.showFio}
          />
        </SectionSlot>
      )}

      {visible.liquidation && (
        <SectionSlot name="Ликвидация" md={6}>
          <LiquidationSection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.absentDebtor && (
        <SectionSlot name="Отсутствующий должник" md={6}>
          <AbsentDebtorSection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.deceased && (
        <SectionSlot name="Умерший должник" md={6}>
          <DeceasedSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            heirs={data?.heirs || []}
            onHeirUpdate={lists.updateHeir}
            onHeirAdd={lists.addHeir}
            onHeirRemove={lists.removeHeir}
          />
        </SectionSlot>
      )}
    </>
  );
};
