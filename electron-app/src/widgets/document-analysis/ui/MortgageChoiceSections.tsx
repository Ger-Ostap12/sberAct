// Выбор по ипотечному делу: вид ипотеки, солидарность и исход иска. Все три
// влияют на то, какой акт получится, и стоят выше полей.
import React from 'react';
import {
  ClaimResolutionSection,
  MortgageKindSection,
  SolidaryLiabilitySection,
  memoFields,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';
// Каждая секция мемоизирована по полям, которые читает сама: принятая
// правка перерисовывает только свою секцию.
const MortgageKind = memoFields(MortgageKindSection);
const SolidaryLiability = memoFields(SolidaryLiabilitySection);
const ClaimResolution = memoFields(ClaimResolutionSection);

export const MortgageChoiceSections: React.FC<{ form: AnalysisFormApi }> = ({ form }) => {
  const { fields, acts, visible } = form;
  return (
    <>
      {visible.mortgageKind && (
        <SectionSlot name="Вид ипотеки">
          <MortgageKind mortgageKind={acts.mortgageKind} onChange={form.setMortgageKind} />
        </SectionSlot>
      )}

      {visible.solidaryLiability && (
        <SectionSlot name="Солидарность">
          <SolidaryLiability editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.claimResolution && (
        <SectionSlot name="Удовлетворение иска">
          <ClaimResolution
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            mortgageKind={acts.mortgageKind}
          />
        </SectionSlot>
      )}
    </>
  );
};
