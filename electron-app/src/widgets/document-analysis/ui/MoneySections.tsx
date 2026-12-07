// Деньги и обязательства: суммы, платёжные поручения, прежнее взыскание,
// договоры и залог.
import React from 'react';
import {
  CollateralSection,
  FinancesSection,
  ObligationsSection,
  PaymentOrdersSection,
  PriorCollectionSection,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';

export const MoneySections: React.FC<{
  form: AnalysisFormApi;
  mode: 'bankruptcy' | 'mortgage';
}> = ({ form, mode }) => {
  const { fields, data, acts, visible, isMortgage, lists } = form;
  return (
    <>
      {visible.finances && (
        // Военная ипотека показывает суммы банка и ЦЖЗ — ей нужна вся строка.
        <SectionSlot name="Финансы" md={isMortgage && acts.mortgageKind === 'military' ? 12 : 6}>
          <FinancesSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            financeBreakdown={data?.financeBreakdown}
            mode={mode}
            mortgageKind={acts.mortgageKind}
          />
        </SectionSlot>
      )}

      {/* Платёжные поручения отдельно от финансов: у самобанкрота блок финансов
          скрыт, а даты ПП депозит и ГП нужны при любом заявителе. */}
      {visible.paymentOrders && (
        <SectionSlot name="Платёжные поручения" md={6}>
          <PaymentOrdersSection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.priorCollection && (
        <SectionSlot name="Сведения о взыскании" md={6}>
          <PriorCollectionSection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.obligations && (
        <SectionSlot name="Обязательства" md={6}>
          <ObligationsSection
            obligations={data?.obligations || []}
            onUpdate={lists.updateObligation}
            onAdd={lists.addObligation}
            onRemove={lists.removeObligation}
            mode={mode}
          />
        </SectionSlot>
      )}

      {visible.collateral && (
        <SectionSlot name="Залог">
          <CollateralSection
            collaterals={data?.collaterals || []}
            onUpdate={lists.updateCollateral}
            onAdd={lists.addCollateral}
            onRemove={lists.removeCollateral}
          />
        </SectionSlot>
      )}
    </>
  );
};
