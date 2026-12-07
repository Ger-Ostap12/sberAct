// Шаг конвертации целиком: фаза экрана, выбор режима, задача конвертера и
// переход к анализу. Виджет остаётся разметкой.
import { useCallback, useRef, useState } from 'react';
import { analyzeDocument, analyzeText } from '@entities/document';
import { docxApplyEdits } from '@entities/converter';
import type { AnalysisResult, AppFailure } from '@shared/api';
import { toAppFailure } from '@shared/api';
import { downloadBlob } from '../lib/download';
import { useConverterBoot, type ConvertMode } from './useConverterBoot';
import { useConvertJob } from './useConvertJob';

export type ConvertPhase =
  | 'starting' // подъём сайдкара конвертера (холодный старт LLM — до минут)
  | 'classify' // POST /convert/analyze: скан или нативный
  | 'ready' // режим определён, ждём кнопку «Конвертировать»
  | 'converting' // задача в конвертере, поллинг статуса
  | 'preview' // текст готов: правка и панель исходного PDF
  | 'analyzing' // «Далее»: правленый текст ушёл в /analyze-text
  | 'error';

interface Вход {
  file: File;
  onComplete: (result: AnalysisResult) => void;
  onBack: () => void;
}

export function useConvertFlow({ file, onComplete, onBack }: Вход) {
  const [phase, setPhase] = useState<ConvertPhase>('starting');
  const [mode, setMode] = useState<ConvertMode>('scan');
  const [stage, setStage] = useState('');
  const [error, setError] = useState<AppFailure | null>(null);
  // Нейтральное сообщение: отмена, предупреждение сервера, «прервать нечем».
  // Это не ошибка — экран ошибки с ним не показывается.
  const [notice, setNotice] = useState<string | null>(null);

  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeJob = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  // Принимает что угодно из catch: строку, Error, структурный отказ конвертера.
  const onFail = useCallback(
    (cause: unknown, fallback: string) => {
      stopPolling();
      setError(toAppFailure(cause, fallback));
      setPhase('error');
    },
    [stopPolling],
  );

  const resetError = useCallback(() => setError(null), []);

  const boot = useConverterBoot({ file, setPhase, setMode, setNotice, resetError, onFail });
  const job = useConvertJob({
    file,
    mode,
    scanFlags: boot.scanFlags,
    setPhase,
    setError,
    setNotice,
    setStage,
    onFail,
    stopPolling,
    pollTimer,
    activeJob,
  });

  // Старый путь без конвертера: pypdf вытащит текст нативного PDF.
  const skip = useCallback(async () => {
    setPhase('analyzing');
    setError(null);
    try {
      onComplete(await analyzeDocument(file));
    } catch (e) {
      onFail(e, 'Анализ без конвертации не удался');
    }
  }, [file, onComplete, onFail]);

  const next = useCallback(async () => {
    setPhase('analyzing');
    setError(null);
    try {
      onComplete(await analyzeText(job.editedText));
    } catch (e) {
      setError(toAppFailure(e, 'Ошибка анализа текста'));
      setPhase('preview');
    }
  }, [job.editedText, onComplete]);

  const baseName = file.name.replace(/\.pdf$/i, '');

  const downloadOriginal = useCallback(() => {
    if (job.docxBlob) downloadBlob(job.docxBlob, `${baseName}.docx`);
  }, [job.docxBlob, baseName]);

  // Правки вставляются в ОРИГИНАЛЬНУЮ вёрстку на бэкенде (/docx-apply-edits).
  const downloadEdited = useCallback(async () => {
    if (!job.docxBlob) return;
    try {
      const blob = await docxApplyEdits(job.docxBlob, job.editedText);
      downloadBlob(blob, `${baseName} (правки).docx`);
    } catch (e) {
      setError(toAppFailure(e, 'Не удалось собрать DOCX с правками'));
    }
  }, [job.docxBlob, job.editedText, baseName]);

  // Конвертер намеренно НЕ гасим: его убивает сторож простоя на бэкенде
  // (CONVERTER_IDLE_TIMEOUT_S). Иначе каждый следующий PDF платил холодным
  // стартом с загрузкой LLM.
  const back = useCallback(() => {
    activeJob.current = null;
    stopPolling();
    onBack();
  }, [onBack, stopPolling]);

  return {
    phase,
    mode,
    setMode,
    stage,
    error,
    notice,
    setNotice,
    boot,
    job,
    skip,
    next,
    downloadOriginal,
    downloadEdited,
    back,
  };
}

/** Всё, что виджет получает от шага конвертации. */
export type ConvertFlowApi = ReturnType<typeof useConvertFlow>;
