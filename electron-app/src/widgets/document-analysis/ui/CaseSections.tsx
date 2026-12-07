// Суд, сроки и стороны дела: блоки, которые юрист смотрит первыми.
import React from 'react';
import {
  CourtSection,
  CreditorSection,
  DatesSection,
  DebtorsSection,
  RepresentativeSection,
  RespondentRepresentativeSection,
  memoFields,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';
// Каждая секция мемоизирована по полям, которые читает сама: принятая
// правка перерисовывает только свою секцию.
const Court = memoFields(CourtSection);
const Dates = memoFields(DatesSection);
const Debtors = memoFields(DebtorsSection);
const Creditor = memoFields(CreditorSection);
const Representative = memoFields(RepresentativeSection);
const RespondentRepresentative = memoFields(RespondentRepresentativeSection);

// Пустой список одной константой: подстановка нового массива на каждый рендер
// отменяла мемоизацию секции.
const ПУСТО: never[] = [];

export const CaseSections: React.FC<{ form: AnalysisFormApi; mode: 'bankruptcy' | 'mortgage' }> = ({
  form,
  mode,
}) => {
  const { fields, data, acts, visible, isMortgage, llm, lists, notices } = form;
  return (
    <>
      {visible.court && (
        <SectionSlot name="Судебная информация" md={6}>
          <Court
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            mode={mode}
            onCourtNameChange={isMortgage ? form.onCourtNameChange : undefined}
          />
        </SectionSlot>
      )}

      {visible.dates && (
        <SectionSlot name="Даты и сроки" md={6}>
          <Dates editedFields={fields} onFieldChange={form.onFieldChange} mode={mode} />
        </SectionSlot>
      )}

      {visible.debtors && (
        <SectionSlot name="Должник" md={6}>
          <Debtors
            debtors={data?.debtors ?? ПУСТО}
            entityType={acts.entityType}
            onUpdate={lists.updateDebtor}
            onAdd={lists.addDebtor}
            onRemove={lists.removeDebtor}
            fieldQuality={llm.checks.quality}
            mode={mode}
            notice={notices.debtors}
            dismissNotice={form.dismissDebtorsNotice}
          />
        </SectionSlot>
      )}

      {visible.creditor && (
        <SectionSlot name="Кредитор" md={6}>
          <Creditor
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            onCreditorChange={form.onCreditorChange}
            banks={form.banks}
            fieldQuality={llm.checks.quality}
            mode={mode}
          />
        </SectionSlot>
      )}

      {visible.representative && (
        <SectionSlot name="Представитель истца" md={6}>
          <Representative editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.respondentRepresentative && (
        <SectionSlot name="Представитель ответчика" md={6}>
          <RespondentRepresentative editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}
    </>
  );
};
