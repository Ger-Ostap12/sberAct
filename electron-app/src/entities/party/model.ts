// Прочие стороны дела: созаёмщик, поручитель, третье лицо.

/** Лёгкая сторона дела с одинаковым набором полей: созаёмщик / поручитель
 *  (ипотека). ТЗ: ФИО, ИНН, адрес проживания. */
export interface PartyLite {
  id: string;
  name: string;
  inn?: string | undefined;
  address?: string | undefined;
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
