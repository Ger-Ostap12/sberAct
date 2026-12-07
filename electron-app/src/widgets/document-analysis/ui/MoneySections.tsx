// Деньги и обязательства: суммы, платёжные поручения, прежнее взыскание,
// договоры и залог.
import React from 'react';
import {
  CollateralSection,
  FinancesSection,
  ObligationsSection,
  PaymentOrdersSection,
  PriorCollectionSection,
  memoFields,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';
// Каждая секция мемоизирована по полям, которые читает сама: принятая
// правка перерисовывает только свою секцию.
const Finances = memoFields(FinancesSection);
const PaymentOrders = memoFields(PaymentOrdersSection);
const PriorCollection = memoFields(PriorCollectionSection);
const Obligations = memoFields(ObligationsSection);
const Collateral = memoFields(CollateralSection);

// Пустой список одной константой: подстановка нового массива на каждый рендер
// отменяла мемоизацию секции.
const ПУСТО: never[] = [];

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
          <Finances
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
          <PaymentOrders editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.priorCollection && (
        <SectionSlot name="Сведения о взыскании" md={6}>
          <PriorCollection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.obligations && (
        <SectionSlot name="Обязательства" md={6}>
          <Obligations
            obligations={data?.obligations ?? ПУСТО}
            onUpdate={lists.updateObligation}
            onAdd={lists.addObligation}
            onRemove={lists.removeObligation}
            mode={mode}
          />
        </SectionSlot>
      )}

      {visible.collateral && (
        <SectionSlot name="Залог">
          <Collateral
            collaterals={data?.collaterals ?? ПУСТО}
            onUpdate={lists.updateCollateral}
            onAdd={lists.addCollateral}
            onRemove={lists.removeCollateral}
          />
        </SectionSlot>
      )}
    </>
  );
};
