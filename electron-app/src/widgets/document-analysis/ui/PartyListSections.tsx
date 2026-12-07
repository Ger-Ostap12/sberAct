// Списки лиц: третьи лица, кредиторы самобанкрота, семья, ипотечные роли.
import React from 'react';
import {
  CoborrowerSection,
  CreditorsListSection,
  FamilySection,
  GuarantorSection,
  MortgagePropertySection,
  ThirdPartiesSection,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';

export const PartyListSections: React.FC<{
  form: AnalysisFormApi;
  mode: 'bankruptcy' | 'mortgage';
}> = ({ form, mode }) => {
  const { fields, data, acts, visible, lists } = form;
  return (
    <>
      {visible.thirdParties && (
        <SectionSlot name="Третьи лица" md={6}>
          <ThirdPartiesSection
            thirdParties={data?.thirdParties || []}
            onUpdate={lists.updateThirdParty}
            onAdd={lists.addThirdParty}
            onRemove={lists.removeThirdParty}
            mode={mode}
          />
        </SectionSlot>
      )}

      {visible.creditorsList && (
        <SectionSlot name="Список кредиторов" md={6}>
          <CreditorsListSection
            creditors={data?.creditors || []}
            onUpdate={lists.updateCreditor}
            onAdd={lists.addCreditor}
            onRemove={lists.removeCreditor}
          />
        </SectionSlot>
      )}

      {visible.family && (
        <SectionSlot name="Семья и опека" md={6}>
          <FamilySection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            offices={form.guardianshipOffices}
          />
        </SectionSlot>
      )}

      {visible.coborrower && (
        <SectionSlot name="Созаёмщик" md={6}>
          <CoborrowerSection
            coborrowers={data?.coborrowers || []}
            onUpdate={lists.updateCoborrower}
            onAdd={lists.addCoborrower}
            onRemove={lists.removeCoborrower}
          />
        </SectionSlot>
      )}

      {visible.guarantor && (
        <SectionSlot name="Поручитель" md={6}>
          <GuarantorSection
            guarantors={data?.guarantors || []}
            onUpdate={lists.updateGuarantor}
            onAdd={lists.addGuarantor}
            onRemove={lists.removeGuarantor}
          />
        </SectionSlot>
      )}

      {visible.mortgageProperty && (
        <SectionSlot name="Недвижимость" md={6}>
          <MortgagePropertySection
            mortgageProperties={data?.mortgageProperties || []}
            onUpdate={lists.updateMortgageProperty}
            onAdd={lists.addMortgageProperty}
            onRemove={lists.removeMortgageProperty}
            mortgageKind={acts.mortgageKind}
          />
        </SectionSlot>
      )}
    </>
  );
};
