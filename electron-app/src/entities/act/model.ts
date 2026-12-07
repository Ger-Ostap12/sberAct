// Судебный акт: выбор, рекомендации разбора и заявления РТК.

import type { CollateralOption } from '@entities/collateral/model';
import type { EntityType } from '@entities/debtor/model';
import type { RTKObligation } from '@entities/obligation/model';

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

export interface RecommendedActs {
  entityType?: EntityType | undefined;
  collateralOption?: CollateralOption | undefined;
  recommendedActIds?: string[] | undefined;
}

// Вид заявления — основная ось: включение в РТК либо инициирование банкротства.
// Самобанкротство — подвид инициирования и живёт отдельным флагом, не значением.
export type ApplicationKind = 'rtk' | 'initiation';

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
