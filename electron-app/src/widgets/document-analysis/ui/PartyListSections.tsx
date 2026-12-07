// Списки лиц: третьи лица, кредиторы самобанкрота, семья, ипотечные роли.
import React from 'react';
import {
  CoborrowerSection,
  CreditorsListSection,
  FamilySection,
  GuarantorSection,
  MortgagePropertySection,
  ThirdPartiesSection,
  memoFields,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';
// Каждая секция мемоизирована по полям, которые читает сама: принятая
// правка перерисовывает только свою секцию.
const ThirdParties = memoFields(ThirdPartiesSection);
const CreditorsList = memoFields(CreditorsListSection);
const Family = memoFields(FamilySection);
const Coborrower = memoFields(CoborrowerSection);
const Guarantor = memoFields(GuarantorSection);
const MortgageProperty = memoFields(MortgagePropertySection);

// Пустой список одной константой: подстановка нового массива на каждый рендер
// отменяла мемоизацию секции.
const ПУСТО: never[] = [];

export const PartyListSections: React.FC<{
  form: AnalysisFormApi;
  mode: 'bankruptcy' | 'mortgage';
}> = ({ form, mode }) => {
  const { fields, data, acts, visible, lists } = form;
  return (
    <>
      {visible.thirdParties && (
        <SectionSlot name="Третьи лица" md={6}>
          <ThirdParties
            thirdParties={data?.thirdParties ?? ПУСТО}
            onUpdate={lists.updateThirdParty}
            onAdd={lists.addThirdParty}
            onRemove={lists.removeThirdParty}
            mode={mode}
          />
        </SectionSlot>
      )}

      {visible.creditorsList && (
        <SectionSlot name="Список кредиторов" md={6}>
          <CreditorsList
            creditors={data?.creditors ?? ПУСТО}
            onUpdate={lists.updateCreditor}
            onAdd={lists.addCreditor}
            onRemove={lists.removeCreditor}
          />
        </SectionSlot>
      )}

      {visible.family && (
        <SectionSlot name="Семья и опека" md={6}>
          <Family
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            offices={form.guardianshipOffices}
          />
        </SectionSlot>
      )}

      {visible.coborrower && (
        <SectionSlot name="Созаёмщик" md={6}>
          <Coborrower
            coborrowers={data?.coborrowers ?? ПУСТО}
            onUpdate={lists.updateCoborrower}
            onAdd={lists.addCoborrower}
            onRemove={lists.removeCoborrower}
          />
        </SectionSlot>
      )}

      {visible.guarantor && (
        <SectionSlot name="Поручитель" md={6}>
          <Guarantor
            guarantors={data?.guarantors ?? ПУСТО}
            onUpdate={lists.updateGuarantor}
            onAdd={lists.addGuarantor}
            onRemove={lists.removeGuarantor}
          />
        </SectionSlot>
      )}

      {visible.mortgageProperty && (
        <SectionSlot name="Недвижимость" md={6}>
          <MortgageProperty
            mortgageProperties={data?.mortgageProperties ?? ПУСТО}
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
