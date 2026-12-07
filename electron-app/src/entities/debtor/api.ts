// Запросы по должнику: справочник органов опеки.

import { guarded } from '@shared/lib';
import { getApi } from '@shared/desktop';
import type { GuardianshipOffice } from '@shared/constants';

export const getGuardianshipOffices = (): Promise<GuardianshipOffice[]> =>
  guarded('Не удалось получить список органов опеки.', () => getApi().getGuardianshipOffices());
