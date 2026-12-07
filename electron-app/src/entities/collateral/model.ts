// Залог и предмет ипотеки: виды, карточки, реквизиты объектов.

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

export type CollateralType = 'real_estate' | 'auto' | 'other';

export type CollateralOption = 'collateral' | 'collateral_auto' | 'no_collateral';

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

/** Вид ипотеки: 'civil' — обычная (гражданская), 'military' — военная (ЦЖЗ,
 *  добавляет ставки/период и формульную сверку в финблок), 'ddu' — договор
 *  долевого участия (финблок как у обычной, доп. поля в «Предмете ипотеки»). */
export type MortgageKind = 'civil' | 'military' | 'ddu';
