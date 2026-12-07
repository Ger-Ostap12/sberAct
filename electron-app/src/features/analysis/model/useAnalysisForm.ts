// Форма анализа целиком: состояние, согласование правил, обработчики и проверка
// перед переходом к генерации. Виджет остаётся разметкой.
import { useMemo, useReducer } from 'react';
import type { ApplicationKind } from '@entities/act';
import type { MortgageKind } from '@entities/collateral';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import { managerFields } from '@entities/manager';
import type { CollateralKinds } from '../lib/collateralSync';
import type { ExtractedData, DocumentData } from '@entities/document';
import { isFnsCreditor } from '@shared/lib';
import { buildSubmitData } from '../lib/buildSubmitData';
import { KIND_LABEL, NO_COLLATERAL, hasCardOfKind, kindsWithoutCards } from '../lib/collateralSync';
import { datesSectionError } from '../lib/dateFields';
import type { IntroducedProcedure } from '../lib/finalActs';
import { judgeSubstitutionError } from '../lib/judgeSubstitution';
import { mortgageAwardsError } from '../lib/mortgageAwards';
import { mortgageChoicesError } from '../lib/mortgageChoices';
import { useBanks } from '../hooks/useBanks';
import { useGuardianshipOffices } from '../hooks/useGuardianshipOffices';
import { formReducer, НАЧАЛЬНОЕ_СОСТОЯНИЕ } from './formState';
import { sectionVisibility } from './sectionVisibility';
import { useAnalysisSeed } from './useAnalysisSeed';
import { useFormSync } from './useFormSync';
import { useListHandlers } from './useListHandlers';
import { useLlmBridge } from './useLlmBridge';

const ПУСТОЙ_ЗАЛОГ: never[] = [];

interface Вход {
  documentData: DocumentData;
  extractedData: ExtractedData | undefined;
  llmCheckJobId: string | undefined;
  mode: 'bankruptcy' | 'mortgage';
  onAnalysisComplete: (data: ExtractedData) => void;
}

export function useAnalysisForm({
  documentData,
  extractedData,
  llmCheckJobId,
  mode,
  onAnalysisComplete,
}: Вход) {
  const isMortgage = mode === 'mortgage';
  const [form, dispatch] = useReducer(formReducer, НАЧАЛЬНОЕ_СОСТОЯНИЕ);
  const { fields, data, acts } = form;
  const fnsCreditor = isFnsCreditor(fields.creditorName);

  // Один и тот же пустой список: `|| []` давал новую ссылку и отменял мемоизацию.
  const collaterals = data?.collaterals ?? ПУСТОЙ_ЗАЛОГ;

  const banks = useBanks();
  const guardianshipOffices = useGuardianshipOffices();

  const introducedProcedure = (data?.fields as Record<string, unknown> | undefined)
    ?.introducedProcedure as IntroducedProcedure | undefined;

  useAnalysisSeed({ state: form, dispatch, documentData, extractedData, isMortgage });
  useFormSync({ state: form, dispatch, fnsCreditor, introducedProcedure });

  const lists = useListHandlers(dispatch);
  const llm = useLlmBridge({
    state: form,
    dispatch,
    llmCheckJobId,
    updateDebtor: lists.updateDebtor,
    updateThirdParty: lists.updateThirdParty,
    updateObligation: lists.updateObligation,
  });

  const visible = useMemo(
    () =>
      sectionVisibility({
        mode,
        applicationKind: acts.applicationKind,
        selfBankruptcy: acts.selfBankruptcy,
        fnsCreditor,
        debtorStatus: acts.debtorStatus,
        hasCreditorsList: (data?.creditors || []).length > 0,
      }),
    [
      mode,
      acts.applicationKind,
      acts.selfBankruptcy,
      acts.debtorStatus,
      fnsCreditor,
      data?.creditors,
    ],
  );

  // Какие поля управляющего показывать — матрица сущности (табличный тест).
  const manager = managerFields({
    applicationKind: acts.applicationKind,
    selfBankruptcy: acts.selfBankruptcy,
    fnsCreditor,
  });

  // Отказы формы: пока они есть, «Продолжить» неактивно.
  const mortgageAwardError = isMortgage
    ? mortgageChoicesError(fields) || mortgageAwardsError(fields, acts.mortgageKind)
    : null;
  const substitutionError = isMortgage ? '' : judgeSubstitutionError(fields);
  const mortgageChoiceError = isMortgage ? mortgageChoicesError(fields) || null : null;
  const datesError = datesSectionError(fields, mode);

  const handlers = useMemo(
    () => ({
      onFieldChange: (field: string, value: string) =>
        dispatch({ type: 'field/set', field, value }),
      // Ипотека: при вводе названия суда подставляются дефолты справочника,
      // уже введённое юристом не затирается (правило в fieldsReducer).
      onCourtNameChange: (value: string) => dispatch({ type: 'courtName/set', value }),
      onCreditorChange: (value: string) => dispatch({ type: 'creditor/pick', value, banks }),
      setEntityType: (value: EntityType | null) => dispatch({ type: 'entityType/set', value }),
      setDebtorStatus: (value: DebtorStatus | null) =>
        dispatch({ type: 'debtorStatus/set', value }),
      // Снятие самобанкротства при переходе в РТК — правило редьюсера.
      setApplicationKind: (value: ApplicationKind) =>
        dispatch({ type: 'applicationKind/set', value }),
      setSelfBankruptcy: (value: boolean) => dispatch({ type: 'selfBankruptcy/set', value }),
      setShortText: (value: boolean) => dispatch({ type: 'shortText/set', value }),
      setMortgageKind: (value: MortgageKind) => dispatch({ type: 'mortgageKind/set', value }),
      toggleActSelection: (actId: string) => dispatch({ type: 'acts/toggle', actId }),
      updateActAdditionalFields: (
        actId: string,
        field: 'reason' | 'forParties' | 'courtRequests',
        value: string,
      ) => dispatch({ type: 'acts/additionalField', actId, field, value }),
      updateActRtkVariant: (
        actId: string,
        variant: 'realization' | 'restructuring' | 'competition' | 'observation' | 'registry',
      ) => dispatch({ type: 'acts/rtkVariant', actId, variant }),
      dismissCollateralNotice: () => dispatch({ type: 'notice/collateral', value: null }),
      dismissDebtorsNotice: () => dispatch({ type: 'notice/debtors', value: null }),
    }),
    [dispatch, banks],
  );

  // Обработчики залога и актов отдельной памяткой: они зависят от карточек
  // залога, а правка поля не должна менять ссылки на них.
  const актыИЗалог = useMemo(
    () => ({
      // Групповая правка актов: набор финальных переставит правило по контексту.
      setActSelections: (ids: string[], selected: boolean) =>
        dispatch({ type: 'acts/bulk', ids, selected, introducedProcedure }),

      /** Снять галку вида, под которой живёт карточка, нельзя: состав залога в
       *  акте разойдётся с тем, что юрист видит в блоке «Залог». */
      toggleCollateralKind: (kind: keyof CollateralKinds, checked: boolean) => {
        if (!checked && hasCardOfKind(kind, collaterals)) {
          dispatch({
            type: 'notice/collateral',
            value: `«${KIND_LABEL[kind]}» подтверждён карточкой в блоке «Залог» — сначала удалите карточку.`,
          });
          return;
        }
        dispatch({ type: 'notice/collateral', value: null });
        dispatch({ type: 'collateralKinds/toggle', kind, checked });
      },

      selectNoCollateral: () => {
        if (collaterals.length > 0) {
          dispatch({
            type: 'notice/collateral',
            value: 'В блоке «Залог» есть карточки — удалите их, чтобы выбрать «Без залога».',
          });
          return;
        }
        dispatch({ type: 'notice/collateral', value: null });
        dispatch({ type: 'collateralKinds/set', value: NO_COLLATERAL });
      },

      /** Отмечен вид залога без карточки: акт напечатает залог, которого в форме
       *  не видно, поэтому переход не даём и говорим, что заполнить. */
      noticeMissingCollateral: (kinds: string[]) =>
        dispatch({
          type: 'notice/collateral',
          value:
            `Отмечено: ${kinds.join(', ')} — но карточка залога не заполнена. ` +
            'Заполните её в блоке «Залог» или снимите галку.',
        }),
    }),
    [dispatch, collaterals, introducedProcedure],
  );

  return {
    form,
    dispatch,
    fields,
    data,
    acts,
    isMortgage,
    fnsCreditor,
    banks,
    guardianshipOffices,
    introducedProcedure,
    visible,
    manager,
    lists,
    llm,
    errors: { mortgageAwardError, substitutionError, datesError },
    mortgageChoiceError,
    notices: form.notices,
    ...handlers,
    ...актыИЗалог,

    /** Отмечен вид залога, а карточки нет: акт напечатает залог, которого в
     *  форме не видно. */
    missingCollateralCards: () => kindsWithoutCards(acts.collateralKinds, collaterals),

    submit: () => {
      if (!data) return;
      onAnalysisComplete(
        buildSubmitData({
          analysisResult: data,
          editedFields: fields,
          entityType: acts.entityType,
          collateralOption: acts.collateralOption,
          debtorStatus: acts.debtorStatus,
          applicationKind: acts.applicationKind,
          selfBankruptcy: acts.selfBankruptcy,
          selectedActs: acts.selectedActs,
          shortText: acts.shortText,
          documentCategory: isMortgage ? 'mortgage' : 'bankruptcy',
          mortgageKind: isMortgage ? acts.mortgageKind : undefined,
        }),
      );
    },
  };
}

/** Всё, что виджет получает от формы: состояние, правила и обработчики. */
export type AnalysisFormApi = ReturnType<typeof useAnalysisForm>;
