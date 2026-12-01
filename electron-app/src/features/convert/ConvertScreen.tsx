import ErrorNotice from '../../shared/components/ErrorNotice';
import type { ConverterStartResult } from '../../services/electronApi';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  LinearProgress,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import ConvertIcon from '@mui/icons-material/AutoFixHigh';
import DownloadIcon from '@mui/icons-material/Download';
import NextIcon from '@mui/icons-material/NavigateNext';
import SkipIcon from '@mui/icons-material/SkipNext';
import { AnalysisResult } from '../../types';
import {
  analyzeDocument,
  analyzeText,
  convertAnalyze,
  convertCancel,
  converterWarmup,
  convertDownload,
  convertHealth,
  ConvertHealthResult,
  convertLog,
  ConvertJobStatus,
  convertNative,
  convertPolish,
  convertProfile,
  convertScan,
  convertStatus,
  converterStart,
  ConvertScanFlags,
  DocxSection,
  docxApplyEdits,
  docxText,
} from '../../services/electronApi';
import { BackendFailure, parseBackendError } from '../../shared/lib/convertErrors';
import { newJobKey } from '../../shared/lib/jobKey';
import { getConverterLlm, getConverterProfile } from '../settings/settingsStore';
import PdfPanel from './PdfPanel';
import SectionedEditor from './SectionedEditor';

type Phase =
  | 'starting' // подъём sidecar-процесса конвертера (холодный старт LLM — до минут)
  | 'classify' // POST /convert/analyze: скан или нативный
  | 'ready' // режим определён, ждём кнопку «Конвертировать»
  | 'converting' // задача в конвертере, поллинг статуса
  | 'preview' // текст готов: правка + панель исходного PDF
  | 'analyzing' // «Далее»: правленый текст ушёл в /analyze-text
  | 'error';

type ConvertMode = 'scan' | 'native';

const POLL_INTERVAL_MS = 1500;

// Задача идёт на сервере, и один обрыв keep-alive не повод её «ронять»:
// терпим до шести подряд неудачных опросов с нарастающей паузой. 404 —
// исключение: задачи нет, повторять нечего.
const POLL_MAX_FAILURES = 6;
const POLL_BACKOFF = 1.7;

// Дефолты скан-режима — РОВНО как у родного фронта конвертера
// (converter/frontend/src/ScanConverter.tsx DEFAULT_FLAGS). Критично:
// no_highlight=false включает подсветку сомнительных слов и их LLM-доочистку;
// без явных флагов API-дефолт no_highlight=true ОТКЛЮЧАЛ доочистку — качество
// распознавания падало (баг, найденный Андреем).
const SCAN_DEFAULT_FLAGS: ConvertScanFlags = {
  no_highlight: false,
  word_order: false,
  iim: true,
  ink_bold: false,
  ocr_preprocess: false,
};

// Настройки распознавания — те же, что в родном фронте конвертера (FLAG_DEFS
// из ScanConverter.tsx): названия, описания и дефолты совпадают, чтобы
// пользователь получал одинаковый результат в обеих программах.
//   invert: галочка показывает обратное значение флага («галочка = включено»).
const SCAN_FLAG_DEFS: {
  key: keyof ConvertScanFlags;
  title: string;
  desc: string;
  invert?: boolean;
}[] = [
  {
    key: 'no_highlight',
    invert: true,
    title: 'Подсвечивать сомнительные слова',
    desc: 'Выделяет жёлтым слова, в распознавании которых программа не уверена. Включено по умолчанию.',
  },
  {
    key: 'iim',
    title: 'Улучшать текст нейросетью (ИИ)',
    desc: 'Локальная нейросеть исправляет ошибки распознавания. Работает чуть дольше. Включено по умолчанию.',
  },
  {
    key: 'ocr_preprocess',
    title: 'Улучшать качество плохих сканов',
    desc: 'Выравнивает наклон и повышает контраст. Помогает тёмным и перекошенным сканам, но может ухудшить чёткие.',
  },
  {
    key: 'word_order',
    title: 'Восстанавливать порядок строк на сложных сканах',
    desc: 'Помогает, когда колонки или строки распознаются вперемешку. Обычно не требуется.',
  },
  {
    key: 'ink_bold',
    title: 'Определять жирный шрифт по толщине букв',
    desc: 'Экспериментальная функция, может ошибаться. По умолчанию выключено.',
  },
];

interface ConvertScreenProps {
  /** Загруженный пользователем PDF. */
  file: File;
  /** Анализ завершён (правленый текст или skip-путь) — переход на шаг analysis. */
  onComplete: (result: AnalysisResult) => void;
  /** Возврат на загрузку (конвертер будет остановлен). */
  onBack: () => void;
}

/**
 * Convert-шаг: PDF → OCR-конвертер (sidecar) → правка распознанного ТЕКСТА
 * (тот же текст, что уходит в анализ — извлечён бэкендом из DOCX полным
 * экстрактором, без потерь HTML-предпросмотра) → «Далее» (/analyze-text).
 * «Скачать DOCX» — оригинальная вёрстка конвертера; «Скачать с правками» —
 * бэкенд вставляет правки в оригинальную вёрстку (/docx-apply-edits).
 */
const ConvertScreen: React.FC<ConvertScreenProps> = ({ file, onComplete, onBack }) => {
  const [phase, setPhase] = useState<Phase>('starting');
  const [mode, setMode] = useState<ConvertMode>('scan');
  const [detectedMode, setDetectedMode] = useState<ConvertMode | null>(null);
  const [detectReason, setDetectReason] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [error, setError] = useState<BackendFailure | null>(null);
  const [docxBlob, setDocxBlob] = useState<Blob | null>(null);
  const [editedText, setEditedText] = useState('');
  const [sections, setSections] = useState<DocxSection[]>([]);
  const [scanFlags, setScanFlags] = useState<ConvertScanFlags>(SCAN_DEFAULT_FLAGS);
  // Нейтральное сообщение: отмена, предупреждение сервера, «прервать нечем».
  // Это не ошибка — экран ошибки с ним не показывается.
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelState, setCancelState] = useState<'idle' | 'stopping'>('idle');
  const [jobId, setJobId] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  // Готовность окружения конвертера. Показываем только когда не готово:
  // иначе юрист узнаёт об отсутствии языков Tesseract лишь через минуту ожидания.
  const [health, setHealth] = useState<ConvertHealthResult | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  // Итоговый статус задачи: по нему видно, скан это и доочищен ли документ.
  const [jobInfo, setJobInfo] = useState<ConvertJobStatus | null>(null);
  const [polishing, setPolishing] = useState(false);
  const [confirmPolish, setConfirmPolish] = useState(false);
  // Текст, каким его отдал конвертер: по нему видно, правил ли юрист документ.
  const pristineText = useRef('');
  // Следующий опрос. Таймауты, а не интервал: тик планируется только после
  // ответа предыдущего, поэтому два тика не могут увидеть done разом и оба
  // скачать документ, и пауза между ними может расти после обрыва.
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Задача, чей результат нам ещё нужен. Тик, начатый до смены файла или ухода
  // с шага, ничего не пишет в состояние — иначе в предпросмотр попадал текст
  // чужого документа.
  const activeJob = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  // Гасим и при размонтировании, и при СМЕНЕ ФАЙЛА: пользователь может вернуться
  // на загрузку и принести другой PDF, пока конвертация первого ещё идёт.
  useEffect(
    () => () => {
      activeJob.current = null;
      stopPolling();
    },
    [file, stopPolling],
  );

  // Подъём конвертера + классификация PDF (авто, при входе на шаг)
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      setPhase('starting');
      setError(null);
      // Холодный старт конвертера — до минуты, плюс бэкенд мог сам ещё подниматься
      // при первом запуске приложения. Тихо ретраим, показывая «запускается», и
      // только после нескольких неудач показываем ошибку — чтобы транзиентные сбои
      // старта не пугали пользователя.
      let started: ConverterStartResult = { ok: false };
      for (let attempt = 0; attempt < 5 && !cancelled; attempt++) {
        started = await converterStart();
        if (cancelled) return;
        if (started.ok) break;
        if (
          [
            'CONVERTER_NOT_INSTALLED',
            'CONVERTER_DEPENDENCY_MISSING',
            'CONVERTER_LIBRARY_MISSING',
            'CONVERTER_ACCESS_DENIED',
            'CONVERTER_PORT_IN_USE',
            'CONVERTER_OUT_OF_MEMORY',
            'CONVERTER_FILE_MISSING',
          ].includes(started.code || '')
        )
          break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (cancelled) return;
      if (!started.ok) {
        setError(parseBackendError(started, 'Конвертер недоступен'));
        setPhase('error');
        return;
      }
      setPhase('classify');
      // Готовность и профиль — удобство, а не обязательность: их отказ не
      // мешает конвертировать, поэтому молча пропускаем.
      try {
        const [state, profile] = await Promise.all([
          convertHealth().catch(() => null),
          convertProfile().catch(() => null),
        ]);
        if (cancelled) return;
        if (state) setHealth(state);
        // Доочистка нейросетью стоит 1,6 ГБ и минуты. Выбор юриста в настройках
        // старше того, что конвертер решил по этой машине.
        const chosen = getConverterLlm();
        if (chosen !== 'auto') {
          setScanFlags((prev) => ({ ...prev, iim: chosen === 'on' }));
        } else if (profile && typeof profile.llm_default === 'boolean') {
          setScanFlags((prev) => ({ ...prev, iim: profile.llm_default }));
        }
      } catch {
        /* окружение не опрошено — работаем без плашки */
      }
      try {
        const verdict = await convertAnalyze(file);
        if (cancelled) return;
        const detected: ConvertMode = verdict.suggested === 'native' ? 'native' : 'scan';
        setDetectedMode(detected);
        setMode(detected);
        setDetectReason(typeof verdict.reason === 'string' ? verdict.reason : null);
        // Скану нужен docling с torch — 15-40 с загрузки. Греем, пока юрист
        // читает рекомендацию и выбирает режим. Нативному он не нужен вовсе.
        if (detected === 'scan') void converterWarmup();
      } catch {
        // Классификация — удобство, не обязательность: даём выбрать руками
        if (!cancelled) setDetectedMode(null);
      }
      if (!cancelled) setPhase('ready');
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [file]);

  // Принимает что угодно из catch: строку, Error, структурный отказ конвертера.
  const failWith = useCallback(
    (cause: unknown, fallback: string) => {
      stopPolling();
      setError(parseBackendError(cause, fallback));
      setPhase('error');
    },
    [stopPolling],
  );

  // Отмена пользователем — не ошибка: возвращаем на выбор режима с пометкой.
  const finishCancelled = useCallback(() => {
    stopPolling();
    setCancelState('idle');
    setNotice('Конвертация отменена.');
    setPhase('ready');
  }, [stopPolling]);

  const handleConvert = useCallback(async () => {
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
      const chosenProfile = getConverterProfile();
      const flags: ConvertScanFlags =
        chosenProfile === 'auto' ? scanFlags : { ...scanFlags, profile: chosenProfile };
      const started =
        mode === 'native' ? await convertNative(file, key) : await convertScan(file, flags, key);
      const jobId = started.job_id;
      // Предупреждение сервера: текстовый слой в скан-режиме или мало памяти
      // под этот файл. Работу не запрещает.
      if (started.warning) setNotice(started.warning);
      activeJob.current = jobId;
      setJobId(jobId);

      // Подряд неудачных опросов. Сбрасывается любым успешным ответом.
      let failures = 0;
      const schedule = (delay: number) => {
        pollTimer.current = setTimeout(() => void tick(), delay);
      };
      const tick = async () => {
        try {
          const status = await convertStatus(jobId);
          if (activeJob.current !== jobId) return;
          failures = 0;
          setProgress(status.progress ?? 0);
          setStage(status.stage || '');
          if (status.warning) setNotice(status.warning);
          if (status.status === 'done') {
            stopPolling();
            const blob = await convertDownload(jobId);
            // Текст для правки — с бэкенда, тем же экстрактором, что анализ
            const extracted = await docxText(blob);
            if (activeJob.current !== jobId) return;
            setDocxBlob(blob);
            setEditedText(extracted.text || '');
            pristineText.current = extracted.text || '';
            setSections(extracted.sections || []);
            setJobInfo(status);
            setPhase('preview');
          } else if (status.status === 'error') {
            // Отмена приходит обычной ошибкой задачи — это не сбой.
            if (status.error_code === 'CANCELLED') {
              finishCancelled();
              return;
            }
            stopPolling();
            setError({
              message: status.error || 'Ошибка конвертации',
              hint:
                status.error_hint ||
                (status.error_code === 'INTERRUPTED'
                  ? 'Конвертер перезапускался во время работы. Нажмите «Повторить».'
                  : undefined),
              code: status.error_code || undefined,
              kind: 'http',
            });
            setPhase('error');
          } else {
            schedule(POLL_INTERVAL_MS);
          }
        } catch (e) {
          if (activeJob.current !== jobId) return;
          const failure = parseBackendError(e, 'Потеряна связь с конвертером');
          failures += 1;
          // Задачи нет — ждать нечего; остальное терпим: работа идёт на сервере.
          if (failure.kind === 'notfound' || failures >= POLL_MAX_FAILURES) {
            failWith(failure, 'Потеряна связь с конвертером');
            return;
          }
          schedule(POLL_INTERVAL_MS * POLL_BACKOFF ** failures);
        }
      };
      schedule(POLL_INTERVAL_MS);
    } catch (e) {
      failWith(e, 'Не удалось запустить конвертацию');
    }
  }, [file, mode, scanFlags, failWith, stopPolling, finishCancelled]);

  // Отмена: 200 — снята из очереди, 202 — остановится на ближайшей проверке
  // (итог придёт обычным опросом), 409 — прервать нечем, 404 — задачи нет.
  const handleCancel = useCallback(async () => {
    const id = activeJob.current;
    if (!id) return;
    setCancelState('stopping');
    setStage('Останавливаем…');
    try {
      const res = await convertCancel(id);
      if (res.state === 'cancelled') finishCancelled();
    } catch (e) {
      const failure = parseBackendError(e, 'Не удалось отменить конвертацию');
      setCancelState('idle');
      if (failure.kind === 'notfound') {
        failWith(failure, 'Не удалось отменить конвертацию');
        return;
      }
      // 409 «прервать нечем» — не ошибка: работа продолжается, просто сообщаем.
      setNotice(failure.message);
    }
  }, [failWith, finishCancelled]);

  // Ожидание конца задачи для доочистки: своя петля, потому что основной опрос
  // живёт внутри handleConvert и завязан на переход фаз.
  const waitForJob = useCallback(async (id: string): Promise<ConvertJobStatus> => {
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
        const failure = parseBackendError(e, 'Потеряна связь с конвертером');
        failures += 1;
        if (failure.kind === 'notfound' || failures >= POLL_MAX_FAILURES) throw e;
      }
    }
  }, []);

  // Доочистка: модель стоит ~1,6 ГБ и минуты, поэтому её запускают по кнопке —
  // юрист сначала смотрит жёлтые подсветки и сам решает, платить ли за неё.
  const runPolish = useCallback(async () => {
    if (!jobId) return;
    setConfirmPolish(false);
    setPolishing(true);
    setNotice(null);
    try {
      await convertPolish(jobId);
      const final = await waitForJob(jobId);
      const blob = await convertDownload(jobId);
      const extracted = await docxText(blob);
      setDocxBlob(blob);
      setEditedText(extracted.text || '');
      pristineText.current = extracted.text || '';
      setSections(extracted.sections || []);
      setJobInfo(final);
      // Сломавшаяся доочистка оставляет документ целым: это предупреждение,
      // а не ошибка — поэтому остаёмся в предпросмотре.
      setNotice(final.error || final.stage || 'Текст доочищен.');
    } catch (e) {
      setNotice(parseBackendError(e, 'Доочистка не удалась').message);
    } finally {
      setPolishing(false);
    }
  }, [jobId, waitForJob]);

  // Доочистка перезаписывает текст целиком, поэтому о правках спрашиваем.
  const handlePolishClick = useCallback(() => {
    if (editedText !== pristineText.current) {
      setConfirmPolish(true);
      return;
    }
    void runPolish();
  }, [editedText, runPolish]);

  const handleRecheckHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      setHealth(await convertHealth());
    } catch (e) {
      setNotice(parseBackendError(e, 'Не удалось проверить готовность конвертера').message);
    } finally {
      setHealthBusy(false);
    }
  }, []);

  // Лог задачи — диагностика для разработчика, не сообщение пользователю.
  const handleShowLog = useCallback(async () => {
    if (!jobId) return;
    setLogBusy(true);
    try {
      const res = await convertLog(jobId, 16384);
      setLog(res.text || 'Лог пуст.');
    } catch (e) {
      setLog(parseBackendError(e, 'Лог задачи недоступен').message);
    } finally {
      setLogBusy(false);
    }
  }, [jobId]);

  // Старый путь без конвертера: pypdf вытащит текст нативного PDF
  const handleSkip = useCallback(async () => {
    setPhase('analyzing');
    setError(null);
    try {
      const result = await analyzeDocument(file);
      onComplete(result);
    } catch (e) {
      failWith(e, 'Анализ без конвертации не удался');
    }
  }, [file, onComplete, failWith]);

  const handleNext = useCallback(async () => {
    setPhase('analyzing');
    setError(null);
    try {
      const result = await analyzeText(editedText);
      onComplete(result);
    } catch (e) {
      setError(parseBackendError(e, 'Ошибка анализа текста'));
      setPhase('preview');
    }
  }, [editedText, onComplete]);

  const triggerDownload = useCallback((blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, []);

  const baseName = file.name.replace(/\.pdf$/i, '');

  const handleDownloadOriginal = useCallback(() => {
    if (docxBlob) triggerDownload(docxBlob, `${baseName}.docx`);
  }, [docxBlob, baseName, triggerDownload]);

  // Правки вставляются в ОРИГИНАЛЬНУЮ вёрстку на бэкенде (/docx-apply-edits)
  const handleDownloadEdited = useCallback(async () => {
    if (!docxBlob) return;
    try {
      const blob = await docxApplyEdits(docxBlob, editedText);
      triggerDownload(blob, `${baseName} (правки).docx`);
    } catch (e) {
      setError(parseBackendError(e, 'Не удалось собрать DOCX с правками'));
    }
  }, [docxBlob, editedText, baseName, triggerDownload]);

  // Конвертер намеренно НЕ гасим: его убивает сторож простоя на бэкенде
  // (CONVERTER_IDLE_TIMEOUT_S). Иначе каждый следующий PDF платил холодным
  // стартом с загрузкой LLM.
  const handleBack = useCallback(() => {
    activeJob.current = null;
    stopPolling();
    onBack();
  }, [onBack, stopPolling]);

  // ── Рендер по фазам ──

  if (phase === 'preview' && docxBlob) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 130px)' }}>
        <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center' }}>
          <Typography variant="h6" sx={{ flexGrow: 1 }}>
            Проверьте распознанный текст{' '}
            <Typography component="span" variant="body2" color="text.secondary">
              (слева — исходный PDF, справа — текст с возможностью правки)
            </Typography>
          </Typography>
          {/* Только для скана и только если доочистка ещё не прогонялась. */}
          {jobInfo?.mode === 'scan' && jobInfo?.polished === false && (
            <Button size="small" onClick={handlePolishClick} disabled={polishing}>
              {polishing ? 'Доочищаем…' : 'Доочистить текст'}
            </Button>
          )}
          <Button size="small" startIcon={<DownloadIcon />} onClick={handleDownloadOriginal}>
            Скачать DOCX
          </Button>
          <Button size="small" startIcon={<DownloadIcon />} onClick={handleDownloadEdited}>
            Скачать с правками
          </Button>
          <Button size="small" onClick={handleBack}>
            Назад
          </Button>
          <Button variant="contained" endIcon={<NextIcon />} onClick={handleNext}>
            Далее
          </Button>
        </Stack>
        {error && (
          <Alert severity="error" sx={{ mb: 1 }}>
            {error.message}
            {error.hint && (
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                {error.hint}
              </Typography>
            )}
          </Alert>
        )}
        {notice && (
          <Alert severity="info" sx={{ mb: 1 }} onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
        {polishing && (
          <Box sx={{ mb: 1 }}>
            <LinearProgress />
            <Typography variant="body2" color="text.secondary">
              {stage || 'Доочистка текста нейросетью…'}
            </Typography>
          </Box>
        )}
        {/* Доочистка перезаписывает текст: о несохранённых правках предупреждаем. */}
        <Dialog open={confirmPolish} onClose={() => setConfirmPolish(false)}>
          <DialogTitle>Доочистить текст?</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              Нейросеть перепроверит распознанный текст и заменит его целиком — ваши правки в этом
              окне потеряются. Скачанные файлы не меняются.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmPolish(false)}>Отмена</Button>
            <Button variant="contained" onClick={runPolish}>
              Доочистить
            </Button>
          </DialogActions>
        </Dialog>
        <Box sx={{ display: 'flex', gap: 1, flexGrow: 1, minHeight: 0 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <PdfPanel file={file} />
          </Box>
          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              backgroundColor: 'grey.200',
              p: sections.length > 0 ? 1 : 2,
              overflow: 'hidden',
              display: 'flex',
            }}
          >
            {sections.length > 0 ? (
              // Посекционный редактор: те же строки extract_text, сгруппированы
              // по меткам; на выходе — канонический текст в исходном порядке.
              <SectionedEditor sections={sections} onChange={setEditedText} />
            ) : (
              // Fallback (не-DOCX/старый бэкенд): единый «лист» с плоским текстом.
              <Box
                component="textarea"
                value={editedText}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                  setEditedText(e.target.value)
                }
                data-testid="text-editor"
                sx={{
                  flex: 1,
                  width: '100%',
                  border: 'none',
                  resize: 'none',
                  outline: 'none',
                  backgroundColor: 'white',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                  px: 4,
                  py: 3,
                  fontFamily: '"Times New Roman", Times, serif',
                  fontSize: '12pt',
                  lineHeight: 1.5,
                }}
              />
            )}
          </Box>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 700, mx: 'auto' }}>
      <Typography variant="h4" component="h1" gutterBottom align="center" sx={{ mb: 3 }}>
        Конвертация PDF
      </Typography>

      <Card>
        <CardContent>
          <Typography variant="body1" sx={{ mb: 2 }}>
            Файл: <strong>{file.name}</strong>{' '}
            <Typography component="span" variant="body2" color="text.secondary">
              ({(file.size / 1024 / 1024).toFixed(2)} MB)
            </Typography>
          </Typography>

          {phase === 'starting' && (
            <Box sx={{ textAlign: 'center', py: 3 }}>
              <CircularProgress sx={{ mb: 1 }} />
              <Typography variant="body1">Запускаем конвертер…</Typography>
              <Typography variant="body2" color="text.secondary">
                Первый запуск загружает модель распознавания — это может занять до минуты
              </Typography>
            </Box>
          )}

          {phase === 'classify' && (
            <Box sx={{ textAlign: 'center', py: 3 }}>
              <CircularProgress sx={{ mb: 1 }} />
              <Typography variant="body1">Определяем тип PDF…</Typography>
            </Box>
          )}

          {phase === 'ready' && (
            <Stack spacing={2}>
              {notice && <Alert severity="info">{notice}</Alert>}
              {/* Окружение не готово: показываем, чего не хватает, до того как
                  пользователь потратит минуту на распознавание. */}
              {health && health.ready === false && (
                <Alert
                  severity="warning"
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={handleRecheckHealth}
                      disabled={healthBusy}
                    >
                      {healthBusy ? 'Проверяем…' : 'Проверить снова'}
                    </Button>
                  }
                >
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    Конвертер не готов к работе
                  </Typography>
                  {(health.problems || []).map((problem) => (
                    <Typography key={problem} variant="body2">
                      {problem}
                    </Typography>
                  ))}
                  {(health.items || [])
                    .filter((item) => item.critical && !item.ok)
                    .map((item) => (
                      <Typography key={item.name} variant="body2" color="text.secondary">
                        {item.name}: {item.detail || 'недоступно'}
                      </Typography>
                    ))}
                </Alert>
              )}
              {detectedMode && (
                <Alert severity="info">
                  {detectReason ||
                    (detectedMode === 'scan'
                      ? 'Похоже, это скан (без текстового слоя) — рекомендуем режим «Скан (OCR)».'
                      : 'В PDF есть текстовый слой — подойдёт быстрый режим «Нативный PDF».')}
                </Alert>
              )}
              <Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  Режим конвертации:
                </Typography>
                <ToggleButtonGroup
                  exclusive
                  value={mode}
                  onChange={(_, value: ConvertMode | null) => value && setMode(value)}
                  size="small"
                >
                  <ToggleButton value="scan">Скан (OCR)</ToggleButton>
                  <ToggleButton value="native">Нативный PDF</ToggleButton>
                </ToggleButtonGroup>
              </Box>

              {mode === 'scan' && (
                <Box>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                    Настройки распознавания:
                  </Typography>
                  <FormGroup>
                    {SCAN_FLAG_DEFS.map(({ key, title, desc, invert }) => {
                      const raw = Boolean(scanFlags[key]);
                      const checked = invert ? !raw : raw;
                      return (
                        <Tooltip key={key} title={desc} placement="right" arrow>
                          <FormControlLabel
                            control={
                              <Checkbox
                                size="small"
                                checked={checked}
                                onChange={(e) =>
                                  setScanFlags((prev) => ({
                                    ...prev,
                                    [key]: invert ? !e.target.checked : e.target.checked,
                                  }))
                                }
                              />
                            }
                            label={<Typography variant="body2">{title}</Typography>}
                          />
                        </Tooltip>
                      );
                    })}
                  </FormGroup>
                </Box>
              )}
              <Stack direction="row" spacing={1}>
                <Button variant="contained" startIcon={<ConvertIcon />} onClick={handleConvert}>
                  Конвертировать
                </Button>
                <Button startIcon={<SkipIcon />} onClick={handleSkip}>
                  Пропустить конвертацию
                </Button>
                <Box sx={{ flexGrow: 1 }} />
                <Button onClick={handleBack}>Назад</Button>
              </Stack>
            </Stack>
          )}

          {phase === 'converting' && (
            <Box sx={{ py: 2 }}>
              <Typography variant="body1" sx={{ mb: 1 }}>
                Конвертируем документ…
              </Typography>
              <LinearProgress
                variant={progress > 0 ? 'determinate' : 'indeterminate'}
                value={Math.round(progress * 100)}
                sx={{ mb: 1 }}
              />
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
                  {stage || 'Распознавание может занять несколько минут'}
                </Typography>
                <Button size="small" onClick={handleCancel} disabled={cancelState === 'stopping'}>
                  {cancelState === 'stopping' ? 'Останавливаем…' : 'Отменить'}
                </Button>
              </Stack>
              {notice && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {notice}
                </Alert>
              )}
            </Box>
          )}

          {phase === 'analyzing' && (
            <Box sx={{ textAlign: 'center', py: 3 }}>
              <CircularProgress sx={{ mb: 1 }} />
              <Typography variant="body1">Анализируем документ…</Typography>
            </Box>
          )}

          {phase === 'error' && (
            <Stack spacing={2}>
              <Alert severity="error">
                <ErrorNotice error={error || 'Не удалось выполнить конвертацию.'} />
              </Alert>
              <Stack direction="row" spacing={1}>
                <Button variant="contained" onClick={handleConvert}>
                  Повторить
                </Button>
                {jobId && (
                  <Button onClick={handleShowLog} disabled={logBusy}>
                    {logBusy ? 'Читаем…' : 'Подробнее'}
                  </Button>
                )}
                <Button startIcon={<SkipIcon />} onClick={handleSkip}>
                  Пропустить конвертацию
                </Button>
                <Box sx={{ flexGrow: 1 }} />
                <Button onClick={handleBack}>Назад</Button>
              </Stack>
              {/* Лог задачи: что именно делал конвертер перед сбоем. */}
              <Collapse in={Boolean(log)} unmountOnExit>
                <Box
                  data-testid="job-log"
                  sx={{
                    maxHeight: 240,
                    overflow: 'auto',
                    backgroundColor: 'grey.100',
                    p: 1,
                    fontFamily: 'Consolas, "Courier New", monospace',
                    fontSize: '0.75rem',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {log}
                </Box>
              </Collapse>
            </Stack>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};

export default ConvertScreen;
