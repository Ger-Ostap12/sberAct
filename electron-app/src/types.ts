export interface DocumentData {
  filePath: string;
  fileName: string;
  fileSize: number;
  uploadDate: Date;
}

export interface Obligation {
  id: string;
  contractNumber: string;
  contractDate: string;
  obligationType: string;
  /** Период взыскания по обязательству (режим «Ипотека»): даты с / по. */
  collectionPeriodFrom?: string | undefined;
  collectionPeriodTo?: string | undefined;
}

export interface ThirdParty {
  id: string;
  name: string;
  birthDate?: string | undefined;
  address?: string | undefined;
  inn?: string | undefined;
  /** ОГРН (режим «Ипотека»): третье лицо — юрлицо. */
  ogrn?: string | undefined;
  snils?: string | undefined;
}

/** Кредитор из блока «Кредиторы:» заявления самобанкрота. Организация:
 *  банк, МФО, коллекторское агентство либо налоговый орган. */
export interface Creditor {
  id: string;
  name: string;
  address?: string | undefined;
  inn?: string | undefined;
  ogrn?: string | undefined;
}

export interface Heir {
  id: string;
  name: string;
  address?: string | undefined;
}

export interface Debtor {
  id: string;
  name: string;
  address?: string | undefined;
  inn?: string | undefined;
  ogrn?: string | undefined;
  ogrnip?: string | undefined;
  birthDate?: string | undefined;
  birthPlace?: string | undefined;
  snils?: string | undefined;
  /** Паспорт (режим «Ипотека», роль «Ответчик»): серия 4 цифры, номер 6 цифр. */
  passportSeries?: string | undefined;
  passportNumber?: string | undefined;
}

/** Категория дела верхнего уровня — выбирается пользователем в меню после анализа.
 *  'bankruptcy' — банкротство (полный функционал), 'collection' — взыскание
 *  (заглушка, в разработке), 'mortgage' — ипотека (форма без банкротных блоков,
 *  с созаёмщиком/поручителем/недвижимостью). Деривируется из documentType. */
export type DocumentCategory = 'bankruptcy' | 'collection' | 'mortgage';

/** Вид ипотеки: 'civil' — обычная (гражданская), 'military' — военная (ЦЖЗ,
 *  добавляет ставки/период и формульную сверку в финблок), 'ddu' — договор
 *  долевого участия (финблок как у обычной, доп. поля в «Предмете ипотеки»). */
export type MortgageKind = 'civil' | 'military' | 'ddu';

/** Лёгкая сторона дела с одинаковым набором полей: созаёмщик / поручитель
 *  (ипотека). ТЗ: ФИО, ИНН, адрес проживания. */
export interface PartyLite {
  id: string;
  name: string;
  inn?: string | undefined;
  address?: string | undefined;
}

/** Предмет ипотеки (режим «Ипотека»): реквизиты одного заложенного объекта.
 *  Поля повторяют плоские ключи извлечения (mortgageCollateral*), но в списке —
 *  чтобы поддержать несколько объектов в одном деле. */
export interface MortgageProperty {
  id: string;
  description?: string | undefined;
  area?: string | undefined;
  cadastralNumber?: string | undefined;
  address?: string | undefined;
  value?: string | undefined;
  startingPrice?: string | undefined;
  appraisalReport?: string | undefined;
  /** Запись в ЕГРН (номер) и её дата. */
  egrnRecord?: string | undefined;
  egrnRecordDate?: string | undefined;
  /** Стратегия определения начальной продажной цены (НПЦ). */
  npcStrategy?: string | undefined;
  /** ДДУ (вид ипотеки 'ddu'): номер договора долевого участия и его дата. */
  dduContract?: string | undefined;
  dduDate?: string | undefined;
}

export type CollateralType = 'real_estate' | 'auto' | 'other';

export interface Collateral {
  id: string;
  collateralType: CollateralType;
  objectName: string;
  collateralValue: string;
  /** Для недвижимости */
  cadastralNumber?: string | undefined;
  address?: string | undefined;
  /** Для авто */
  vin?: string | undefined;
  brandModel?: string | undefined;
  /** Для иного */
  otherDescription?: string | undefined;
}

export interface RecommendedActs {
  entityType?: EntityType | undefined;
  collateralOption?: CollateralOption | undefined;
  recommendedActIds?: string[] | undefined;
}

/** Претензия контракта поля к извлечённому значению (backend: field_contract). */
export interface FieldIssue {
  field: string;
  /** Человекочитаемая причина — показывается юристу как есть. */
  reason: string;
  /** Что стояло в поле до чистки. */
  value: string;
  /** true — поле вычищено (значение было чужим), false — оставлено с пометкой. */
  cleared: boolean;
}

/** Уровень доверия к полю (backend: field_contract.assess_quality). */
export interface FieldQuality {
  /** 'low' — есть претензия; 'high' — подтверждено независимо (справочник,
   *  контрольная сумма); 'medium' — извлечено паттерном, подтвердить нечем. */
  level: 'low' | 'medium' | 'high';
  reasons: string[];
  /** Откуда значение, если слой это знает: 'registry' — справочник,
   *  'document' — текст заявления, 'party-block' — запись своей стороны,
   *  'llm-check' — подтверждено фоновой проверкой модели. */
  source?: 'registry' | 'document' | 'party-block' | 'llm-check' | undefined;
  /** Для 'low': вычищено ли поле. */
  cleared?: boolean | undefined;
}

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

export interface TemplateType {
  id: string;
  name: string;
  description: string;
  category: string;
  fields: TemplateField[];
  previewImage?: string | undefined;
}

export interface TemplateField {
  name: string;
  label: string;
  type: 'text' | 'date' | 'number' | 'select' | 'textarea';
  required: boolean;
  defaultValue?: string | undefined;
  options?: string[] | undefined;
  validation?: {
    minLength?: number | undefined;
    maxLength?: number | undefined;
    pattern?: string | undefined;
  };
}

export interface GeneratedDocument {
  id: string;
  templateType: string;
  fileName: string;
  filePath: string;
  generationDate: Date;
  status: 'generated' | 'error';
  errorMessage?: string | undefined;
}

export interface AnalysisResult {
  success: boolean;
  data?: ExtractedData | undefined;
  error?: string | undefined;
  suggestions?: string[] | undefined;
  /** Номер фоновой LLM-проверки: её ставит бэкенд, форма её не ждёт. */
  llmCheckJobId?: string | undefined;
}

export interface GenerationRequest {
  templateType: string;
  data: ExtractedData;
  outputFormat?: 'docx' | 'pdf' | undefined;
}

export interface GenerationResult {
  success: boolean;
  documentId?: string | undefined;
  filePath?: string | undefined;
  error?: string | undefined;
}

// Специфичные типы для РТК
export interface RTKApplication {
  type: 'single_obligation' | 'multiple_obligations';
  applicant: {
    name: string;
    address: string;
    inn?: string | undefined;
    ogrn?: string | undefined;
  };
  court: {
    name: string;
    address: string;
  };
  case: {
    number: string;
    date: string;
  };
  obligations: RTKObligation[];
  totalAmount: number;
  currency: string;
}

export interface RTKObligation {
  id: string;
  type: string;
  amount: number;
  currency: string;
  contractNumber?: string | undefined;
  contractDate?: string | undefined;
  creditor: string;
  debtor: string;
  basis: string;
}

export interface RTKDecision {
  type: 'single_obligation' | 'multiple_obligations';
  court: {
    name: string;
    address: string;
  };
  case: {
    number: string;
    date: string;
  };
  decision: {
    date: string;
    number: string;
  };
  applicant: {
    name: string;
    address: string;
  };
  obligations: RTKObligation[];
  totalAmount: number;
  currency: string;
  inclusionDate: string;
  registryNumber: string;
}

// Типы для выбора судебных актов
export type EntityType = 'individual' | 'legal' | 'ip' | 'kfh';
export type CollateralOption = 'collateral' | 'collateral_auto' | 'no_collateral';

export type DebtorStatus = 'absent' | 'liquidation' | 'deceased';

// Вид заявления — основная ось: включение в РТК либо инициирование банкротства.
// Самобанкротство — подвид инициирования и живёт отдельным флагом, не значением.
export type ApplicationKind = 'rtk' | 'initiation';

export interface SelectedAct {
  id: string;
  name: string;
  category: 'final' | 'acceptance' | 'intermediate';
  selected: boolean;

  rtkVariant?:
    | 'realization'
    | 'restructuring'
    | 'competition'
    | 'observation'
    | 'registry'
    | undefined;
  additionalFields?: {
    reason?: string | undefined;
    forParties?: string | undefined;
    courtRequests?: string | undefined; // Запросы суда (для актов "Отложение", "Определение о принятии", "Принятие после Б/Д")
  };
}

export interface ActSelection {
  entityType: EntityType | null;
  collateralOption: CollateralOption | null;
  selectedActs: SelectedAct[];
}
