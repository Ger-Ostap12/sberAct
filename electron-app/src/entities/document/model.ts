// Документ дела: что загрузил юрист и что из него извлёк разбор.

import type { RecommendedActs } from '@entities/act/model';
import type { Collateral, MortgageKind, MortgageProperty } from '@entities/collateral/model';
import type { Creditor } from '@entities/creditor/model';
import type { Debtor, Heir } from '@entities/debtor/model';
import type { FieldIssue, FieldQuality } from '@entities/llm-check/model';
import type { Obligation } from '@entities/obligation/model';
import type { PartyLite, ThirdParty } from '@entities/party/model';

export interface DocumentData {
  filePath: string;
  fileName: string;
  fileSize: number;
  uploadDate: Date;
}

/** Категория дела верхнего уровня — выбирается пользователем в меню после анализа.
 *  'bankruptcy' — банкротство (полный функционал), 'collection' — взыскание
 *  (заглушка, в разработке), 'mortgage' — ипотека (форма без банкротных блоков,
 *  с созаёмщиком/поручителем/недвижимостью). Деривируется из documentType. */
export type DocumentCategory = 'bankruptcy' | 'collection' | 'mortgage';

export interface ExtractedData {
  documentType: string;
  confidence: number;
  entityType?: 'individual' | 'legal' | undefined;
  recommendedActs?: RecommendedActs | undefined;
  fields: {
    applicantName?: string | undefined;
    applicantAddress?: string | undefined;
    applicationDate?: string | undefined;
    courtName?: string | undefined;
    caseNumber?: string | undefined;
    // Ранее вынесенное решение другого суда (взыскание по делу до банкротства)
    priorCourtName?: string | undefined;
    priorCaseNumber?: string | undefined;
    priorAmount?: string | undefined;
    priorDecisionDate?: string | undefined;
    priorStateDuty?: string | undefined;
    debtAmount?: string | undefined;
    creditorName?: string | undefined;
    debtorName?: string | undefined;
    contractNumber?: string | undefined;
    contractDate?: string | undefined;
    obligationType?: string | undefined;
    principalDebt?: string | undefined;
    loanDebt?: string | undefined;
    interest?: string | undefined;
    penalties?: string | undefined;
    forfeit?: string | undefined;
    totalDebt?: string | undefined;
    principalDebt13?: string | undefined;
    interest14?: string | undefined;
    forfeit15?: string | undefined;
    stateDuty16?: string | undefined;
    creditAmount?: string | undefined;
    creditTermMonths?: string | undefined;
    creditInterestRate?: string | undefined;
    creditPenaltyRate?: string | undefined;
    ogrnip?: string | undefined;
    ipHasCollateral?: string | undefined;
    sourceDocumentType?: string | undefined;
    additionalInfo?: string | undefined;
    // Дополнительные поля для финансового управляющего
    managerName?: string | undefined;
    managerBirthDate?: string | undefined;
    managerAddress?: string | undefined;
    managerInn?: string | undefined;
    // Поля для третьих лиц
    thirdPartyName?: string | undefined;
    thirdPartyBirthDate?: string | undefined;
    thirdPartyAddress?: string | undefined;
    thirdPartyInn?: string | undefined;
    thirdPartySnils?: string | undefined;
    [key: string]: string | undefined;
  };
  obligations?: Obligation[] | undefined;
  collaterals?: Collateral[] | undefined;

  financeBreakdown?: Record<string, string[]> | null | undefined;

  fieldIssues?: FieldIssue[] | undefined;

  fieldQuality?: Record<string, FieldQuality> | undefined;

  applicationKind?: 'self_bankruptcy' | null | undefined;

  debtorStatusHint?: 'liquidation' | 'absent' | 'deceased' | null | undefined;

  documentTypeWarning?: {
    documentType: string;
    regexFamily: 'rtk' | 'initiation';
    semanticFamily: 'rtk' | 'initiation';
    message: string;
  } | null;
  /** Предупреждение: имя должника, найденное вторым способом (NER-харвест +
   *  ролевой якорь «Должник/Ответчик»), не совпало с извлечённым regex
   *  `debtorName`. Та же идея, что documentTypeWarning; `debtorName` не меняется
   *  (источник истины — regex), только сигнал перепроверить вручную. */
  debtorNameWarning?: {
    regexName: string;
    semanticName: string;
    message: string;
  } | null;
  /** Предупреждение: тип лица, который подразумевает regex-тип документа, не
   *  совпал с типом лица, определённым по реквизитам (ИНН/ОГРНИП формат, орг.-
   *  форма в имени должника). Та же идея, что и documentTypeWarning, но без
   *  эмбеддингов — оба сигнала уже вычислены пайплайном. */
  entityTypeWarning?: {
    documentType: string;
    expectedEntityType: 'individual' | 'legal' | 'ip';
    actualEntityType: string;
    message: string;
  } | null;
  /** Предупреждение: тип документа подразумевает наличие/отсутствие залога
   *  (по суффиксу *_collateral / mortgage_claim), но извлечённый список
   *  collaterals[] говорит обратное. Та же идея, что entityTypeWarning —
   *  сверка уже вычисленных сигналов, без новой модели. */
  collateralWarning?: {
    documentType: string;
    expectedCollateral: boolean;
    actualCollateral: boolean;
    message: string;
  } | null;
  thirdParties?: ThirdParty[] | undefined;
  /** Кредиторы, перечисленные САМИМ должником (заявление самобанкрота). В прочих
   *  заявлениях кредитор один и живёт в полях creditor*, поэтому список пуст. */
  creditors?: Creditor[] | undefined;
  /** Наследники умершего должника — заполняется только для статуса «Умерший». */
  heirs?: Heir[] | undefined;
  debtors?: Debtor[] | undefined;
  /** Созаёмщики (режим «Ипотека»). Предзаполняются из со-должников, правятся вручную. */
  coborrowers?: PartyLite[] | undefined;
  /** Поручители (режим «Ипотека»). Предзаполняются из третьих лиц, правятся вручную. */
  guarantors?: PartyLite[] | undefined;
  /** Предметы ипотеки (режим «Ипотека»). Заложенных объектов может быть несколько —
   *  храним массивом, как третьих лиц. Первый засевается из извлечённых полей. */
  mortgageProperties?: MortgageProperty[] | undefined;
  /** Вид ипотеки, авто-детект бэкендом ('military' — если ФГКУ «Росвоенипотека»/
   *  продукт «Военная ипотека»). Инициализирует переключатель, пользователь может сменить. */
  mortgageKind?: MortgageKind | undefined;
  rawText: string;
  metadata: {
    pageCount: number;
    wordCount: number;
    language: string;
  };
}
