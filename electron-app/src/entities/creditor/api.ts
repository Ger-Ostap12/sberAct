// Запросы по кредитору: единый реестр банков с бэкенда.

import { guarded } from '@shared/lib';
import { getApi } from '@shared/desktop';
import type { Bank } from '@shared/constants';

export const getBanks = (): Promise<Bank[]> =>
  guarded('Не удалось получить список кредиторов.', () => getApi().getBanks());
