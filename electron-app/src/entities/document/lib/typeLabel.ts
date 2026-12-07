// Человекочитаемые названия типов документа, которые отдаёт разбор
// (backend classify_mixin.classify_document). Чип «Тип документа» был
// захардкожен на «Заявление о включении в РТК» независимо от реального типа.
export const DOCUMENT_TYPE_LABEL: Record<string, string> = {
  rtk_application: 'Заявление о включении в реестр требований кредиторов',
  initiation_legal: 'Заявление о признании должника (ЮЛ) банкротом',
  initiation_physical: 'Заявление о признании должника (ФЛ) банкротом',
  ip_collection: 'Исковое заявление о взыскании с ИП',
  ip_collection_collateral: 'Исковое заявление о взыскании с ИП (с залогом)',
  ip_collection_collateral_auto: 'Исковое заявление о взыскании с ИП (залог — авто)',
  ip_enforcement_statement: 'Заявление о признании ИП банкротом',
  ip_enforcement_statement_collateral: 'Заявление о признании ИП банкротом (с залогом)',
  ip_enforcement_realization: 'Заявление о банкротстве ИП (реализация имущества)',
  ip_enforcement_realization_collateral: 'Заявление о банкротстве ИП (реализация, с залогом)',
  ip_enforcement_restructuring: 'Заявление о банкротстве ИП (реструктуризация долгов)',
  ip_enforcement_restructuring_collateral:
    'Заявление о банкротстве ИП (реструктуризация, с залогом)',
  legal_collection: 'Исковое заявление о взыскании с ЮЛ',
  legal_collection_collateral: 'Исковое заявление о взыскании с ЮЛ (с залогом)',
  legal_collection_collateral_auto: 'Исковое заявление о взыскании с ЮЛ (залог — авто)',
  mortgage_claim: 'Исковое заявление об обращении взыскания на заложенное имущество',
  observation_collateral: 'Заявление о введении наблюдения (с залогом)',
  competition_collateral: 'Заявление о введении конкурсного производства (с залогом)',
  physical_realization_collateral: 'Заявление о банкротстве ФЛ (реализация, с залогом)',
  physical_restructuring_collateral: 'Заявление о банкротстве ФЛ (реструктуризация, с залогом)',
  unknown: 'Тип не определён',
};

export const documentTypeLabel = (
  documentType: string | undefined,
  isSelfBankruptcy: boolean,
): string => {
  if (!documentType) return 'Не определён';
  const base = DOCUMENT_TYPE_LABEL[documentType] || documentType;
  return isSelfBankruptcy ? `${base} (самобанкротство)` : base;
};
