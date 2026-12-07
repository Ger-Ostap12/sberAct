// Задача конвертера: запуск, опрос, отмена, доочистка и лог. Опрос живёт
// таймаутами, а не интервалом: тик планируется только после ответа предыдущего,
// поэтому два тика не могут увидеть done разом и оба скачать документ.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  convertCancel,
  convertLog,
  convertNative,
  convertScan,
  convertStatus,
} from '@entities/converter';
import type { AppFailure, ConvertJobStatus, ConvertScanFlags, DocxSection } from '@shared/api';
import { toAppFailure } from '@shared/api';
import { getConverterProfile, newJobKey } from '@shared/lib';
import { fetchJobResult, type JobResult } from '../lib/jobResult';
import { POLL_INTERVAL_MS, jobFailure, pollDelay, pollGaveUp } from './polling';
import type { ConvertMode } from './useConverterBoot';
import { usePolish } from './usePolish';

interface Вход {
  file: File;
  mode: ConvertMode;
  scanFlags: ConvertScanFlags;
  setPhase: (phase: 'ready' | 'converting' | 'preview' | 'error') => void;
  setError: (error: AppFailure | null) => void;
  setNotice: (text: string | null) => void;
  setStage: (text: string) => void;
  onFail: (cause: unknown, fallback: string) => void;
  stopPolling: () => void;
  /** Таймер следующего опроса — им владеет экран: его гасят и при уходе с шага. */
  pollTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  /** Задача, чей результат ещё нужен: тик чужой задачи в состояние не пишет. */
  activeJob: React.MutableRefObject<string | null>;
}

export function useConvertJob({
  file,
  mode,
  scanFlags,
  setPhase,
  setError,
  setNotice,
  setStage,
  onFail,
  stopPolling,
  pollTimer,
  activeJob,
}: Вход) {
  const [progress, setProgress] = useState(0);
  const [docxBlob, setDocxBlob] = useState<Blob | null>(null);
  const [editedText, setEditedText] = useState('');
  const [sections, setSections] = useState<DocxSection[]>([]);
  const [cancelState, setCancelState] = useState<'idle' | 'stopping'>('idle');
  const [jobId, setJobId] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  // Итоговый статус задачи: по нему видно, скан это и доочищен ли документ.
  const [jobInfo, setJobInfo] = useState<ConvertJobStatus | null>(null);
  // Текст, каким его отдал конвертер: по нему видно, правил ли юрист документ.
  const pristineText = useRef('');

  const принять = useCallback((result: JobResult, status: ConvertJobStatus) => {
    setDocxBlob(result.blob);
    setEditedText(result.text);
    pristineText.current = result.text;
    setSections(result.sections);
    setJobInfo(status);
  }, []);

  const polish = usePolish({
    jobId,
    activeJob,
    editedText,
    pristineText,
    apply: принять,
    setStage,
    setNotice,
  });

  // Отмена пользователем — не ошибка: возвращаем на выбор режима с пометкой.
  const finishCancelled = useCallback(() => {
    stopPolling();
    setCancelState('idle');
    setNotice('Конвертация отменена.');
    setPhase('ready');
  }, [stopPolling, setNotice, setPhase]);

  const start = useCallback(async () => {
    setPhase('converting');
    setProgress(0);
    setStage('Отправляем документ…');
    setError(null);
    setNotice(null);
    setLog(null);
    setCancelState('idle');
    try {
      // Ключ на одно нажатие: сетевой сбой повторит запрос, а конвертер отдаст
      // ту же задачу. «Повторить» после ошибки даёт новый ключ — это уже
      // осознанная вторая попытка.
      const key = newJobKey();
      // Профиль идёт полем запроса, а не настройкой сайдкара: он перезапускается
      // сторожем простоя, а наш выбор должен действовать всегда.
      const профиль = getConverterProfile();
      const flags: ConvertScanFlags =
        профиль === 'auto' ? scanFlags : { ...scanFlags, profile: профиль };
      const started =
        mode === 'native' ? await convertNative(file, key) : await convertScan(file, flags, key);
      const id = started.job_id;
      // Предупреждение сервера: текстовый слой в скан-режиме или мало памяти
      // под этот файл. Работу не запрещает.
      if (started.warning) setNotice(started.warning);
      activeJob.current = id;
      setJobId(id);

      let failures = 0;
      const schedule = (delay: number) => {
        pollTimer.current = setTimeout(() => void tick(), delay);
      };
      const tick = async () => {
        try {
          const status = await convertStatus(id);
          if (activeJob.current !== id) return;
          failures = 0;
          setProgress(status.progress ?? 0);
          setStage(status.stage || '');
          if (status.warning) setNotice(status.warning);
          if (status.status === 'done') {
            stopPolling();
            const результат = await fetchJobResult(id);
            if (activeJob.current !== id) return;
            принять(результат, status);
            setPhase('preview');
          } else if (status.status === 'error') {
            // Отмена приходит обычной ошибкой задачи — это не сбой.
            if (status.error_code === 'CANCELLED') {
              finishCancelled();
              return;
            }
            stopPolling();
            setError(jobFailure(status));
            setPhase('error');
          } else {
            schedule(POLL_INTERVAL_MS);
          }
        } catch (e) {
          if (activeJob.current !== id) return;
          const failure = toAppFailure(e, 'Потеряна связь с конвертером');
          failures += 1;
          if (pollGaveUp(failure, failures)) {
            onFail(failure, 'Потеряна связь с конвертером');
            return;
          }
          schedule(pollDelay(failures));
        }
      };
      schedule(POLL_INTERVAL_MS);
    } catch (e) {
      onFail(e, 'Не удалось запустить конвертацию');
    }
  }, [
    file,
    mode,
    scanFlags,
    activeJob,
    pollTimer,
    onFail,
    stopPolling,
    finishCancelled,
    принять,
    setError,
    setNotice,
    setPhase,
    setStage,
  ]);

  // Отмена: 200 — снята из очереди, 202 — остановится на ближайшей проверке
  // (итог придёт обычным опросом), 409 — прервать нечем, 404 — задачи нет.
  const cancel = useCallback(async () => {
    const id = activeJob.current;
    if (!id) return;
    setCancelState('stopping');
    setStage('Останавливаем…');
    try {
      const res = await convertCancel(id);
      if (res.state === 'cancelled') finishCancelled();
    } catch (e) {
      const failure = toAppFailure(e, 'Не удалось отменить конвертацию');
      setCancelState('idle');
      if (failure.status === 404) {
        onFail(failure, 'Не удалось отменить конвертацию');
        return;
      }
      // 409 «прервать нечем» — не ошибка: работа продолжается, просто сообщаем.
      setNotice(failure.userMessage);
    }
  }, [activeJob, onFail, finishCancelled, setNotice, setStage]);

  // Лог задачи — диагностика для разработчика, не сообщение пользователю.
  const showLog = useCallback(async () => {
    if (!jobId) return;
    setLogBusy(true);
    try {
      const res = await convertLog(jobId, 16384);
      setLog(res.text || 'Лог пуст.');
    } catch (e) {
      setLog(toAppFailure(e, 'Лог задачи недоступен').userMessage);
    } finally {
      setLogBusy(false);
    }
  }, [jobId]);

  // Гасим и при размонтировании, и при СМЕНЕ ФАЙЛА: пользователь может вернуться
  // на загрузку и принести другой PDF, пока конвертация первого ещё идёт.
  useEffect(
    () => () => {
      activeJob.current = null;
      stopPolling();
    },
    [file, stopPolling, activeJob],
  );

  return {
    progress,
    docxBlob,
    editedText,
    setEditedText,
    sections,
    cancelState,
    jobId,
    log,
    logBusy,
    jobInfo,
    polishing: polish.polishing,
    confirmPolish: polish.confirmPolish,
    setConfirmPolish: polish.setConfirmPolish,
    runPolish: polish.run,
    askPolish: polish.ask,
    start,
    cancel,
    showLog,
  };
}
