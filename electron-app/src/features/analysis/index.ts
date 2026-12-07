// Фасад модуля: снаружи модуль виден только отсюда.
export * from './lib/LlmChecksContext';
export * from './lib/LlmHintsContext';
export { default as FieldIssuesPanel } from './sections/FieldIssuesPanel';
export * from './sections/FieldIssuesPanel';

// Мемоизация секции по прочитанным полям: ею виджет оборачивает секции.
export { memoFields } from './lib/memoFields';

// Правила обязательного выбора по ипотеке: их проверяет и виджет.
export * from './lib/mortgageChoices';

// Состояние формы: виджет собирает разметку, правила остаются здесь.
export { FormStateProvider } from './model/FormContext';
export * from './model/FormContext';
export { useAnalysisForm } from './model/useAnalysisForm';
export type { AnalysisFormApi } from './model/useAnalysisForm';
export { sectionVisibility } from './model/sectionVisibility';
export type { SectionId, VisibilityContext } from './model/sectionVisibility';

// Секции формы: блоки полей, из которых виджет собирает рабочее место юриста.
export { default as AbsentDebtorSection } from './sections/AbsentDebtorSection';
export { default as ActSelectionSection } from './sections/ActSelectionSection';
export { default as ClaimResolutionSection } from './sections/ClaimResolutionSection';
export { default as CoborrowerSection } from './sections/CoborrowerSection';
export { default as CollateralSection } from './sections/CollateralSection';
export { default as CollateralWarning } from './sections/CollateralWarning';
export { default as CourtSection } from './sections/CourtSection';
export { default as CreditorSection } from './sections/CreditorSection';
export { default as CreditorsListSection } from './sections/CreditorsListSection';
export { default as DatesSection } from './sections/DatesSection';
export { default as DebtorNameWarning } from './sections/DebtorNameWarning';
export { default as DebtorsSection } from './sections/DebtorsSection';
export { default as DeceasedSection } from './sections/DeceasedSection';
export { default as DocumentTypeWarning } from './sections/DocumentTypeWarning';
export { default as EntityTypeWarning } from './sections/EntityTypeWarning';
export { default as FamilySection } from './sections/FamilySection';
export { default as FinancesSection } from './sections/FinancesSection';
export { default as GuarantorSection } from './sections/GuarantorSection';
export { default as LiquidationSection } from './sections/LiquidationSection';
export { default as LlmChecksProgress } from './sections/LlmChecksProgress';
export { default as LlmHintsProgress } from './sections/LlmHintsProgress';
export { default as ManagerSection } from './sections/ManagerSection';
export { default as MortgageKindSection } from './sections/MortgageKindSection';
export { default as MortgagePropertySection } from './sections/MortgagePropertySection';
export { default as ObligationsSection } from './sections/ObligationsSection';
export { default as PaymentOrdersSection } from './sections/PaymentOrdersSection';
export { default as PriorCollectionSection } from './sections/PriorCollectionSection';
export { default as RepresentativeSection } from './sections/RepresentativeSection';
export { default as RespondentRepresentativeSection } from './sections/RespondentRepresentativeSection';
export { default as SolidaryLiabilitySection } from './sections/SolidaryLiabilitySection';
export { default as ThirdPartiesSection } from './sections/ThirdPartiesSection';
