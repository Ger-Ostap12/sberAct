// Проверка поля: претензия контракта и уровень доверия.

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
