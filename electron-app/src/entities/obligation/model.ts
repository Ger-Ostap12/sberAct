// Обязательство должника: договор, период, суммы в заявлении РТК.

export interface Obligation {
  id: string;
  contractNumber: string;
  contractDate: string;
  obligationType: string;
  /** Период взыскания по обязательству (режим «Ипотека»): даты с / по. */
  collectionPeriodFrom?: string | undefined;
  collectionPeriodTo?: string | undefined;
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
