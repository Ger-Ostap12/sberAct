import { useState, useEffect } from 'react';
import { GuardianshipOffice } from '../../../shared/constants/guardianship';
import { getGuardianshipOffices } from '../../../services/electronApi';
import { log } from '../../../shared/lib/log';

/**
 * Загружает органы опеки по районам Ростова с бэкенда (GET /guardianship) один раз
 * при монтировании. Пока грузится или если бэкенд недоступен — пустой массив:
 * выпадающий список будет пуст, наименование и адрес юрист введёт руками.
 */
export const useGuardianshipOffices = (): GuardianshipOffice[] => {
  const [offices, setOffices] = useState<GuardianshipOffice[]>([]);

  useEffect(() => {
    let active = true;
    getGuardianshipOffices()
      .then((list) => {
        if (active) setOffices(Array.isArray(list) ? list : []);
      })
      .catch((e) => {
        log.failure(e, 'Не удалось загрузить органы опеки.');
      });
    return () => {
      active = false;
    };
  }, []);

  return offices;
};
