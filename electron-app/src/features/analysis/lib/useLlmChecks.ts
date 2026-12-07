import { useEffect, useMemo, useRef, useState } from 'react';
import { llmChecksCancel, llmChecksStatus } from '@entities/llm-check';
import { LlmCheckResult } from '@shared/api';
import { FieldIssue, FieldQuality } from '@entities/llm-check';

/**
 * Фоновая проверка полей выбором кандидата. Задачу ставит бэкенд при анализе,
 * форма её не ждёт и только дочитывает результаты по мере готовности.
 *
 * Слой НИЧЕГО не подставляет: совпало — доверие выше, другой кандидат —
 * пометка с двумя значениями, ноль — «сомнительно». Значение разбора остаётся
 * на месте в любом случае.
 *
 * Хук, а не контекст (в отличие от подсказок): оба места потребления —
 * панель внимания и карта доверия — лежат на верхнем уровне формы.
 */

const POLL_INTERVAL_MS = 2000;
/** Опрос переживает несколько неудачных тиков: сайдкар мог ещё подниматься. */
const MAX_POLL_FAILURES = 3;

export interface LlmChecks {
  /** true — проверка идёт, поля ещё могут получить пометку. */
  running: boolean;
  checksDone: number;
  checksTotal: number;
  /** Поле, которое считается прямо сейчас: его имя видно в прогрессе. */
  current?: string | null | undefined;
  /** Пометки «другое значение» и «сомнительно» для панели внимания. */
  issues: FieldIssue[];
  /** Доверие с учётом проверки: подтверждение поднимает medium до high. */
  quality?: Record<string, FieldQuality> | undefined;
  /** Исход по полю или undefined, если его ещё не проверяли. */
  resultFor: (field: string) => LlmCheckResult | undefined;
  /** Значения для пустых полей, прошедшие все пять условий. */
  fills: { field: string; value: string; reason: string }[];
}

export function useLlmChecks(jobId?: string, base?: Record<string, FieldQuality>): LlmChecks {
  const [results, setResults] = useState<LlmCheckResult[]>([]);
  const [checksDone, setChecksDone] = useState(0);
  const [checksTotal, setChecksTotal] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const failures = useRef(0);

  useEffect(() => {
    if (!jobId) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    setRunning(true);
    setResults([]);
    failures.current = 0;
    // Тик опроса вынесен из setInterval: таймеру нужна функция без промиса,
    // иначе отказ внутри неё остаётся необработанным.
    const tick = async () => {
      try {
        const status = await llmChecksStatus(jobId);
        failures.current = 0;
        setResults(status.results || []);
        setChecksDone(status.checksDone || 0);
        setChecksTotal(status.checksTotal || 0);
        setCurrent(status.current || null);
        if (status.status !== 'running' && status.status !== 'queued') {
          stop();
          setRunning(false);
        }
      } catch {
        failures.current += 1;
        if (failures.current >= MAX_POLL_FAILURES) {
          stop();
          setRunning(false);
        }
      }
    };
    timer = setInterval(() => {
      void tick();
    }, POLL_INTERVAL_MS);

    return () => {
      stop();
      setRunning(false);
      // Брошенная задача держит железо: юрист уже ушёл к другому документу.
      void llmChecksCancel(jobId);
    };
  }, [jobId]);

  return useMemo<LlmChecks>(() => {
    const byField = new Map(results.map((r) => [r.field, r]));
    const quality: Record<string, FieldQuality> | undefined = base ? { ...base } : undefined;
    const merged: Record<string, FieldQuality> = quality || {};
    results.forEach((r) => {
      const current = merged[r.field];
      // Расхождение красит поле рамкой со СВОИМ поводом: пометка контракта и
      // пометка проверки должны оставаться различимыми, в том числе в тултипе.
      if (r.verdict === 'different' && r.issue) {
        merged[r.field] = {
          level: 'low',
          reasons: [...(current?.reasons || []), r.issue.reason],
          source: 'llm-check',
        };
        return;
      }
      if (!r.quality) return;
      // Претензия контракта остаётся претензией: согласие модели не отменяет
      // провалившуюся контрольную сумму, поэтому low не поднимаем.
      if (current?.level === 'low') return;
      merged[r.field] = {
        level: 'high',
        reasons: [...(current?.reasons || []), ...r.quality.reasons],
        source: r.quality.source,
      };
    });
    return {
      running,
      checksDone,
      checksTotal,
      current,
      issues: results.map((r) => r.issue).filter((i): i is FieldIssue => !!i),
      quality: base || results.length ? merged : undefined,
      resultFor: (field: string) => byField.get(field),
      fills: results
        .map((r) => r.fill)
        .filter((f): f is { field: string; value: string; reason: string } => !!f),
    };
  }, [results, running, checksDone, checksTotal, current, base]);
}
