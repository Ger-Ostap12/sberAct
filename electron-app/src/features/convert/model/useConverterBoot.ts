// Вход на шаг конвертации: поднять сайдкар, опросить окружение и определить,
// скан это или нативный PDF.
import { useCallback, useEffect, useState } from 'react';
import {
  convertAnalyze,
  convertHealth,
  convertProfile,
  converterStart,
  converterWarmup,
} from '@entities/converter';
import type { ConvertHealthResult, ConvertScanFlags, ConverterStartResult } from '@shared/api';
import { toAppFailure } from '@shared/api';
import { getConverterLlm } from '@shared/lib';
import { startRetryPointless } from './polling';
import { SCAN_DEFAULT_FLAGS } from './scanSettings';

export type ConvertMode = 'scan' | 'native';

/** Холодный старт конвертера — до минуты, и бэкенд мог сам ещё подниматься.
 *  Тихо повторяем, показывая «запускается». */
const ПОПЫТОК_СТАРТА = 5;
const ПАУЗА_СТАРТА_МС = 3000;

interface Вход {
  file: File;
  setPhase: (phase: 'starting' | 'classify' | 'ready') => void;
  setMode: (mode: ConvertMode) => void;
  setNotice: (text: string | null) => void;
  resetError: () => void;
  onFail: (cause: unknown, fallback: string) => void;
}

export function useConverterBoot({ file, setPhase, setMode, setNotice, resetError, onFail }: Вход) {
  const [detectedMode, setDetectedMode] = useState<ConvertMode | null>(null);
  const [detectReason, setDetectReason] = useState<string | null>(null);
  const [scanFlags, setScanFlags] = useState<ConvertScanFlags>(SCAN_DEFAULT_FLAGS);
  const [health, setHealth] = useState<ConvertHealthResult | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setPhase('starting');
      resetError();
      let started: ConverterStartResult = { ok: false };
      for (let attempt = 0; attempt < ПОПЫТОК_СТАРТА && !cancelled; attempt++) {
        started = await converterStart();
        if (cancelled) return;
        if (started.ok || startRetryPointless(started.code)) break;
        await new Promise((r) => setTimeout(r, ПАУЗА_СТАРТА_МС));
      }
      if (cancelled) return;
      if (!started.ok) {
        onFail(started, 'Конвертер недоступен');
        return;
      }
      setPhase('classify');

      // Готовность и профиль — удобство, а не обязательность: их отказ не мешает
      // конвертировать, поэтому молча пропускаем.
      try {
        const [state, profile] = await Promise.all([
          convertHealth().catch(() => null),
          convertProfile().catch(() => null),
        ]);
        if (cancelled) return;
        if (state) setHealth(state);
        // Доочистка нейросетью стоит 1,6 ГБ и минуты. Выбор юриста в настройках
        // старше того, что конвертер решил по этой машине.
        const выбор = getConverterLlm();
        if (выбор !== 'auto') {
          setScanFlags((prev) => ({ ...prev, iim: выбор === 'on' }));
        } else if (profile && typeof profile.llm_default === 'boolean') {
          setScanFlags((prev) => ({ ...prev, iim: profile.llm_default }));
        }
      } catch {
        /* окружение не опрошено — работаем без плашки */
      }

      try {
        const вердикт = await convertAnalyze(file);
        if (cancelled) return;
        const режим: ConvertMode = вердикт.suggested === 'native' ? 'native' : 'scan';
        setDetectedMode(режим);
        setMode(режим);
        setDetectReason(typeof вердикт.reason === 'string' ? вердикт.reason : null);
        // Скану нужен docling с torch — 15-40 с загрузки. Греем, пока юрист
        // читает рекомендацию. Нативному он не нужен вовсе.
        if (режим === 'scan') void converterWarmup();
      } catch {
        // Классификация — удобство, не обязательность: даём выбрать руками.
        if (!cancelled) setDetectedMode(null);
      }
      if (!cancelled) setPhase('ready');
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [file, setPhase, setMode, resetError, onFail]);

  const recheckHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      setHealth(await convertHealth());
    } catch (e) {
      setNotice(toAppFailure(e, 'Не удалось проверить готовность конвертера').userMessage);
    } finally {
      setHealthBusy(false);
    }
  }, [setNotice]);

  return {
    detectedMode,
    detectReason,
    scanFlags,
    setScanFlags,
    health,
    healthBusy,
    recheckHealth,
  };
}
