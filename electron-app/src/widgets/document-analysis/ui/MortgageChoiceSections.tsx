// Выбор по ипотечному делу: вид ипотеки, солидарность и исход иска. Все три
// влияют на то, какой акт получится, и стоят выше полей.
import React from 'react';
import {
  ClaimResolutionSection,
  MortgageKindSection,
  SolidaryLiabilitySection,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';

export const MortgageChoiceSections: React.FC<{ form: AnalysisFormApi }> = ({ form }) => {
  const { fields, acts, visible } = form;
  return (
    <>
      {visible.mortgageKind && (
        <SectionSlot name="Вид ипотеки">
          <MortgageKindSection mortgageKind={acts.mortgageKind} onChange={form.setMortgageKind} />
        </SectionSlot>
      )}

      {visible.solidaryLiability && (
        <SectionSlot name="Солидарность">
          <SolidaryLiabilitySection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.claimResolution && (
        <SectionSlot name="Удовлетворение иска">
          <ClaimResolutionSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            mortgageKind={acts.mortgageKind}
          />
        </SectionSlot>
      )}
    </>
  );
};
