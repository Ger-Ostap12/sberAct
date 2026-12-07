// Суд, сроки и стороны дела: блоки, которые юрист смотрит первыми.
import React from 'react';
import {
  CourtSection,
  CreditorSection,
  DatesSection,
  DebtorsSection,
  RepresentativeSection,
  RespondentRepresentativeSection,
  type AnalysisFormApi,
} from '@features/analysis';
import { SectionSlot } from './SectionSlot';

export const CaseSections: React.FC<{ form: AnalysisFormApi; mode: 'bankruptcy' | 'mortgage' }> = ({
  form,
  mode,
}) => {
  const { fields, data, acts, visible, isMortgage, llm, lists, notices } = form;
  return (
    <>
      {visible.court && (
        <SectionSlot name="Судебная информация" md={6}>
          <CourtSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
            mode={mode}
            onCourtNameChange={isMortgage ? form.onCourtNameChange : undefined}
          />
        </SectionSlot>
      )}

      {visible.dates && (
        <SectionSlot name="Даты и сроки" md={6}>
          <DatesSection editedFields={fields} onFieldChange={form.onFieldChange} mode={mode} />
        </SectionSlot>
      )}

      {visible.debtors && (
        <SectionSlot name="Должник" md={6}>
          <DebtorsSection
            debtors={data?.debtors || []}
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
          <CreditorSection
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
          <RepresentativeSection editedFields={fields} onFieldChange={form.onFieldChange} />
        </SectionSlot>
      )}

      {visible.respondentRepresentative && (
        <SectionSlot name="Представитель ответчика" md={6}>
          <RespondentRepresentativeSection
            editedFields={fields}
            onFieldChange={form.onFieldChange}
          />
        </SectionSlot>
      )}
    </>
  );
};
