import { useState, useEffect } from 'react';
import { Bank } from '../../../shared/constants/banks';
import { normalizeBanks } from '../../../shared/lib/banks';
import { log } from '../../../shared/lib/log';
import { getBanks } from '../../../services/electronApi';

/**
 * Загружает единый реестр банков с бэкенда (GET /banks) один раз при монтировании.
 * Пока грузится или если бэкенд недоступен — возвращает пустой массив (дропдаун
 * покажет только ручной ввод; document-first — ничего не ломается).
 */
export const useBanks = (): Bank[] => {
  const [banks, setBanks] = useState<Bank[]>([]);

  useEffect(() => {
    let active = true;
    getBanks()
      .then((list) => {
        const { banks: valid, dropped } = normalizeBanks(list);
        // Неполная запись реестра — повод для записи в диагностику, а не для
        // пустого списка кредиторов: остальные банки по-прежнему годны.
        if (dropped)
          log.warn(
            'Реестр кредиторов: пропущено негодных записей — ' + dropped,
            'Загрузка реестра кредиторов',
          );
        if (active) setBanks(valid);
      })
      .catch((e) => {
        log.failure(e, 'Не удалось загрузить реестр кредиторов.');
      });
    return () => {
      active = false;
    };
  }, []);

  return banks;
};
