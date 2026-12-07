// Кредитор: банк, МФО, коллектор либо налоговый орган.

/** Кредитор из блока «Кредиторы:» заявления самобанкрота. Организация:
 *  банк, МФО, коллекторское агентство либо налоговый орган. */
export interface Creditor {
  id: string;
  name: string;
  address?: string | undefined;
  inn?: string | undefined;
  ogrn?: string | undefined;
}
