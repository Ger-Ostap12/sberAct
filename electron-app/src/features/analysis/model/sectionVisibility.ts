// Какие секции формы видны. Раньше условие стояло у каждого блока разметки, и
// правило «у ФНС залога не бывает» приходилось искать в JSX; здесь оно одно и
// проверяется таблицей.
import type { ApplicationKind } from '@entities/act';
import type { DebtorStatus } from '@entities/debtor';

export interface VisibilityContext {
  /** Режим формы: банкротство или ипотека. */
  mode: 'bankruptcy' | 'mortgage';
  applicationKind: ApplicationKind;
  selfBankruptcy: boolean;
  /** Заявитель — уполномоченный орган (ФНС). */
  fnsCreditor: boolean;
  debtorStatus: DebtorStatus | null;
  /** Список кредиторов разбора не пуст (шапка самобанкрота). */
  hasCreditorsList: boolean;
}

export type SectionId =
  | 'warnings'
  | 'actSelection'
  | 'mortgageKind'
  | 'solidaryLiability'
  | 'claimResolution'
  | 'court'
  | 'dates'
  | 'debtors'
  | 'creditor'
  | 'representative'
  | 'respondentRepresentative'
  | 'fnsColumns'
  | 'manager'
  | 'liquidation'
  | 'absentDebtor'
  | 'deceased'
  | 'thirdParties'
  | 'creditorsList'
  | 'family'
  | 'coborrower'
  | 'guarantor'
  | 'mortgageProperty'
  | 'finances'
  | 'financesInFnsColumn'
  | 'paymentOrders'
  | 'priorCollection'
  | 'obligations'
  | 'collateral';

type Правило = (к: VisibilityContext & { ипотека: boolean }) => boolean;

// Причина у каждой строки — почему блок не показывается, а не просто «скрыт».
const ПРАВИЛА: Record<SectionId, Правило> = {
  // Предупреждения разбора и выбор актов — только банкротство, ипотека их
  // не использует.
  warnings: ({ ипотека }) => !ипотека,
  actSelection: ({ ипотека }) => !ипотека,

  mortgageKind: ({ ипотека }) => ипотека,
  solidaryLiability: ({ ипотека }) => ипотека,
  claimResolution: ({ ипотека }) => ипотека,
  representative: ({ ипотека }) => ипотека,
  respondentRepresentative: ({ ипотека }) => ипотека,
  coborrower: ({ ипотека }) => ипотека,
  guarantor: ({ ипотека }) => ипотека,
  mortgageProperty: ({ ипотека }) => ипотека,

  court: () => true,
  dates: () => true,
  debtors: () => true,

  // У самобанкрота кредитора-заявителя нет.
  creditor: ({ selfBankruptcy }) => !selfBankruptcy,

  // ФНС: «Управляющий» и «Финансы» встык в левой колонке, «Сведения о
  // взыскании» в правой — построчная сетка даёт пустоту от высоких финансов.
  fnsColumns: ({ ипотека, fnsCreditor }) => !ипотека && fnsCreditor,
  manager: ({ ипотека, fnsCreditor }) => !ипотека && !fnsCreditor,

  // Статус должника подразумевает свой блок сведений.
  liquidation: ({ ипотека, debtorStatus }) => !ипотека && debtorStatus === 'liquidation',
  absentDebtor: ({ ипотека, debtorStatus }) => !ипотека && debtorStatus === 'absent',
  deceased: ({ ипотека, debtorStatus }) => !ипотека && debtorStatus === 'deceased',

  // У ФНС третьих лиц, обязательств и залога не бывает.
  thirdParties: ({ fnsCreditor }) => !fnsCreditor,
  obligations: ({ fnsCreditor }) => !fnsCreditor,
  collateral: ({ ипотека, fnsCreditor }) => !ипотека && !fnsCreditor,

  // Кредиторов перечисляет сам должник — только в заявлении самобанкрота.
  creditorsList: ({ hasCreditorsList }) => hasCreditorsList,

  // Семья и опека: от них зависят абзацы о браке, детях и органе опеки.
  family: ({ ипотека, selfBankruptcy }) => selfBankruptcy && !ипотека,

  // У самобанкрота финансов нет: ни один шаблон самобанкротства не содержит
  // маркеров [12]-[17], суммы туда не попадают ни при каком раскладе.
  finances: ({ selfBankruptcy, fnsCreditor }) => !selfBankruptcy && !fnsCreditor,

  // В ФНС-колонке финансы стоят под управляющим. У самобанкрота их нет и там:
  // суммы по кредиторам в его акт не попадают.
  financesInFnsColumn: ({ selfBankruptcy }) => !selfBankruptcy,

  // Депозит и госпошлина платятся при подаче заявления о банкротстве; при
  // включении в РТК и в ипотеке их нет.
  paymentOrders: ({ ипотека, applicationKind }) => !ипотека && applicationKind !== 'rtk',

  priorCollection: ({ ипотека, fnsCreditor }) => !ипотека && !fnsCreditor,
};

export function sectionVisibility(контекст: VisibilityContext): Record<SectionId, boolean> {
  const вход = { ...контекст, ипотека: контекст.mode === 'mortgage' };
  const итог = {} as Record<SectionId, boolean>;
  (Object.keys(ПРАВИЛА) as SectionId[]).forEach((id) => {
    итог[id] = ПРАВИЛА[id](вход);
  });
  return итог;
}
