// Доочистка распознанного текста нейросетью. Модель стоит ~1,6 ГБ и минуты,
// поэтому её запускают кнопкой: юрист сначала смотрит жёлтые подсветки и сам
// решает, платить ли за неё.
import React, { useCallback, useState } from 'react';
import { convertPolish, convertStatus } from '@entities/converter';
import type { ConvertJobStatus } from '@shared/api';
import { toAppFailure } from '@shared/api';
import { fetchJobResult, type JobResult } from '../lib/jobResult';
import { POLL_INTERVAL_MS, pollGaveUp } from './polling';

interface Вход {
  jobId: string | null;
  activeJob: React.MutableRefObject<string | null>;
  /** Текст в окне и текст, каким его отдал конвертер: по ним видно правки. */
  editedText: string;
  pristineText: React.MutableRefObject<string>;
  apply: (result: JobResult, status: ConvertJobStatus) => void;
  setStage: (text: string) => void;
  setNotice: (text: string | null) => void;
}

export function usePolish({
  jobId,
  activeJob,
  editedText,
  pristineText,
  apply,
  setStage,
  setNotice,
}: Вход) {
  const [polishing, setPolishing] = useState(false);
  const [confirmPolish, setConfirmPolish] = useState(false);

  // Своя петля ожидания: основной опрос завязан на переход фаз экрана.
  const waitForJob = useCallback(
    async (id: string): Promise<ConvertJobStatus> => {
      let failures = 0;
      for (;;) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        if (activeJob.current !== id) throw new Error('Задача больше не актуальна');
        try {
          // eslint-disable-next-line no-await-in-loop
          const status = await convertStatus(id);
          failures = 0;
          setStage(status.stage || '');
          if (status.status === 'done' || status.status === 'error') return status;
        } catch (e) {
          failures += 1;
          if (pollGaveUp(toAppFailure(e, 'Потеряна связь с конвертером'), failures)) throw e;
        }
      }
    },
    [activeJob, setStage],
  );

  const run = useCallback(async () => {
    if (!jobId) return;
    setConfirmPolish(false);
    setPolishing(true);
    setNotice(null);
    try {
      await convertPolish(jobId);
      const final = await waitForJob(jobId);
      apply(await fetchJobResult(jobId), final);
      // Сломавшаяся доочистка оставляет документ целым: это предупреждение,
      // а не ошибка — поэтому остаёмся в предпросмотре.
      setNotice(final.error || final.stage || 'Текст доочищен.');
    } catch (e) {
      setNotice(toAppFailure(e, 'Доочистка не удалась').userMessage);
    } finally {
      setPolishing(false);
    }
  }, [jobId, waitForJob, apply, setNotice]);

  // Доочистка перезаписывает текст целиком, поэтому о правках спрашиваем.
  const ask = useCallback(() => {
    if (editedText !== pristineText.current) {
      setConfirmPolish(true);
      return;
    }
    void run();
  }, [editedText, pristineText, run]);

  return { polishing, confirmPolish, setConfirmPolish, run, ask };
}
