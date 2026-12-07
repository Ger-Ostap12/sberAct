import { ApplicationKind, SelectedAct } from '@entities/act';
import { CollateralOption, MortgageKind } from '@entities/collateral';
import { DebtorStatus, EntityType } from '@entities/debtor';
import { DocumentCategory, ExtractedData } from '@entities/document';
import { formatJudgeName } from '@shared/lib';
import { withMortgageAwards } from './mortgageAwards';

export interface SubmitDataInput {
  analysisResult: ExtractedData;
  editedFields: Record<string, string>;
  entityType: EntityType | null;
  collateralOption: CollateralOption | null;
  debtorStatus: DebtorStatus | null;
  applicationKind: ApplicationKind;
  /** Самобанкротство — подвид инициирования, на бэкенд уезжает как kind='self'. */
  selfBankruptcy?: boolean | undefined;
  selectedActs: SelectedAct[];
  /** Чекбокс «Короткий текст»: доп. генерация резолютивки основной процедуры. */
  shortText?: boolean | undefined;
  /** Категория дела: 'bankruptcy' (по умолчанию) или 'mortgage'. */
  documentCategory?: DocumentCategory | undefined;
  /** Вид ипотеки, выбранный юристом. Перебивает автоопределение анализатора. */
  mortgageKind?: MortgageKind | undefined;
}

/**
 * Готовит итоговые данные для передачи на генерацию (бывшая логика handleContinue).
 * Перенесено 1:1: приоритет editedFields, ФИО судьи → «Фамилия И.О.», синхронизация
 * пар полей сумм (loanDebt↔principalDebt, interest↔interest14, forfeit↔forfeit15,
 * penalties→forfeit, stateDuty↔stateDuty16). Чистая функция — тестируется напрямую.
 */
export const buildSubmitData = (input: SubmitDataInput): ExtractedData => {
  const {
    analysisResult,
    editedFields,
    entityType,
    collateralOption,
    debtorStatus,
    applicationKind,
    selfBankruptcy,
    selectedActs,
    shortText,
    documentCategory,
    mortgageKind,
  } = input;

  // Бэкенд различает три вида ('rtk' | 'other' | 'self'), фронт — две оси.
  // Самобанкротство старше инициирования: при нём роутинг идёт по своим папкам.
  const wireApplicationKind =
    selfBankruptcy && applicationKind !== 'rtk'
      ? 'self'
      : applicationKind === 'rtk'
        ? 'rtk'
        : 'other';

  // Финальный тип лица: выбранный пользователем (с приведением) или автоопределённый
  const finalEntityType: 'individual' | 'legal' = entityType
    ? entityType === 'ip' || entityType === 'kfh'
      ? 'individual'
      : entityType === 'legal'
        ? 'legal'
        : 'individual'
    : analysisResult.entityType || 'individual';

  const selected = selectedActs.filter((a) => a.selected);

  const updatedData: ExtractedData = {
    ...analysisResult,
    entityType: finalEntityType,
    fields: {
      ...analysisResult.fields,
      ...editedFields,
      // Оригинальный выбор пользователя — в поля для передачи в backend
      selectedEntityType: entityType || undefined,
      selectedCollateralOption: collateralOption || undefined,
      selectedDebtorStatus: debtorStatus || '',
      selectedApplicationKind: wireApplicationKind,
      selectedActsIds: selected.map((a) => a.id).join(',') || undefined,
      selectedActsData: JSON.stringify(selected) || undefined,
      // Выбор акта заменяет также прежнее скрытое значение из анализа.
      final_rtk_inclusion_variant:
        selected.find((a) => a.id === 'final_rtk_inclusion')?.rtkVariant || undefined,
      selectedShortText: wireApplicationKind === 'rtk' && shortText ? 'true' : undefined,
      // Выбор юриста в блоке «Вид ипотеки»: бэкенд по нему выбирает решение-резолютивку.
      selectedMortgageKind: mortgageKind || undefined,
      documentCategory: documentCategory || undefined,
    },
    collaterals: analysisResult.collaterals || [],
    thirdParties: analysisResult.thirdParties || [],
    debtors: analysisResult.debtors || [],
    heirs: analysisResult.heirs || [],
    coborrowers: analysisResult.coborrowers || [],
    guarantors: analysisResult.guarantors || [],
    mortgageProperties: analysisResult.mortgageProperties || [],
  };

  // ФИО судьи → «Фамилия И.О.». Полное ФИО уезжает рядом: отчество даёт род,
  // без него бэкенд не склонит фамилию в «в составе судьи …».
  if (updatedData.fields && updatedData.fields.judge) {
    updatedData.fields.judgeFullName = updatedData.fields.judge;
    updatedData.fields.judge = formatJudgeName(updatedData.fields.judge);
  }

  if (updatedData.fields) {
    const fields = updatedData.fields;
    if (documentCategory !== 'mortgage' && editedFields.judgeSubstitutionEnabled === 'true') {
      fields.judgeSubstitutionEnabled = 'true';
      fields.substituteJudgeFullName = editedFields.substituteJudge || '';
      fields.substituteJudge = formatJudgeName(editedFields.substituteJudge || '');
    } else {
      delete fields.judgeSubstitutionEnabled;
      delete fields.substituteJudge;
      delete fields.substituteJudgeFullName;
    }
  }

  // Синхронизация полей сумм (перенесено 1:1)
  const f = updatedData.fields;
  if (f) {
    // Три поля маркера [13] сводим к ОДНОМУ значению — тому, что юрист видит
    // в поле «Основной долг» (FinancesSection показывает
    // `principalDebt || loanDebt`). Прежняя односторонняя синхронизация
    // заполняла только пустое, и при двух разных числах в акт уезжало то,
    // которое раньше попало в словарь, а не то, которое на экране.
    const оснДолг = (f.principalDebt || f.loanDebt || '').trim();
    f.principalDebt = оснДолг;
    f.principalDebt13 = оснДолг;
    f.loanDebt = оснДолг;

    if (f.interest && !f.interest14) {
      f.interest14 = f.interest;
    }
    if (f.interest14 && !f.interest) {
      f.interest = f.interest14;
    }

    if (f.forfeit && !f.forfeit15) {
      f.forfeit15 = f.forfeit;
    }
    if (f.forfeit15 && !f.forfeit) {
      f.forfeit = f.forfeit15;
    }

    if (f.penalties && !f.forfeit15) {
      f.forfeit15 = f.penalties;
      f.forfeit = f.penalties;
    }

    if (f.stateDuty && !f.stateDuty16) {
      f.stateDuty16 = f.stateDuty;
    }
    if (f.stateDuty16 && !f.stateDuty) {
      f.stateDuty = f.stateDuty16;
    }
  }

  const selectedKind = mortgageKind || analysisResult.mortgageKind || 'civil';
  if (documentCategory === 'mortgage') {
    if (selectedKind === 'ddu' || selectedKind === 'military') {
      // Для ДДУ подставляем показанные значения, даже если старый алиас заполнен.
      f.forfeit = editedFields.forfeit ?? f.forfeit ?? f.forfeit15 ?? '';
      f.forfeit15 = f.forfeit;
      f.interest = editedFields.interest ?? f.interest ?? f.interest14 ?? '';
      f.interest14 = f.interest;
      f.stateDuty16 =
        editedFields.stateDuty16 ?? editedFields.stateDuty ?? f.stateDuty16 ?? f.stateDuty ?? '';
      f.stateDuty = f.stateDuty16;
    }
    updatedData.fields = withMortgageAwards(updatedData.fields, selectedKind);
  }

  return updatedData;
};
