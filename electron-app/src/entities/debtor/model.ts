// Должник (ответчик), его тип лица, статус и наследники.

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

export type DebtorStatus = 'absent' | 'liquidation' | 'deceased';

// Типы для выбора судебных актов
export type EntityType = 'individual' | 'legal' | 'ip' | 'kfh';

export interface Heir {
  id: string;
  name: string;
  address?: string | undefined;
}
