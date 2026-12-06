import { guarded } from '../shared/lib/diagnostics';
import { log } from '../shared/lib/log';
import type { DiagnosticEvent } from '../shared/lib/diagnostics';
import { AppError } from '../shared/api';
import { AnalysisResult, ExtractedData, FieldIssue } from '../types';
import { Bank } from '../shared/constants/banks';
import { GuardianshipOffice } from '../shared/constants/guardianship';
import { webApi } from './webApi';
import { isLlmHintsEnabled } from '../features/settings/settingsStore';

// ── Формы запросов/ответов backend (snake_case — как отдаёт Python/preload) ──

export interface GenerateDocumentRequest {
  template_type: string;
  data: Record<string, unknown>;
}

/** Ответ /generate-document. Один документ (document_id/file_path) ИЛИ пакет
 *  (documents/document_ids/count). Ключи snake_case — приходят от backend как есть. */
export interface GenerateDocumentResult {
  success: boolean;
  document_id?: string;
  file_path?: string;
  documents?: Record<string, unknown>;
  document_ids?: string[];
  count?: number;
  error?: string;
  /** Выбранные акты, которые сгенерировать не удалось: нет файла шаблона либо
   *  ветки маппинга. Генерация при этом успешна для остальных актов. */
  warnings?: string[];
}

export interface DownloadAllDocumentsRequest {
  /** Список id через запятую. */
  document_ids: string;
  /** Пустая строка → диалог выбора места сохранения. */
  download_path: string;
}

export interface DownloadResult {
  success: boolean;
  filePath?: string;
  error?: string;
}

/** Файл, выбранный системным диалогом: путь остаётся в main, окно держит id. */
export interface PickedFile {
  id: string;
  name: string;
}

// ── OCR-конвертер PDF→DOCX (sidecar; все HTTP-вызовы идут через прокси
//    /convert/* нашего бэкенда — порт конвертера наружу не течёт) ──

/** Результат классификации PDF конвертером (POST /convert/analyze). */
export interface ConvertClassifyResult {
  /** Рекомендация конвертера: 'scan' — образ без текстового слоя, 'native' — текст выделяется. */
  suggested?: 'scan' | 'native';
  confidence?: string;
  /** Человекочитаемое объяснение рекомендации (показываем пользователю). */
  reason?: string;
  [key: string]: unknown;
}

/** Флаги скан-режима конвертера (form-поля POST /convert/scan). */
export interface ConvertScanFlags {
  no_highlight?: boolean | undefined;
  word_order?: boolean | undefined;
  iim?: boolean | undefined;
  ink_bold?: boolean | undefined;
  ocr_preprocess?: boolean | undefined;
  /** Разовое переопределение ресурсного профиля (auto|lean|balanced|full). */
  profile?: string | undefined;
}

/** Одна подсказка теневого LLM-слоя. Ничего не подставляет — только сигнал. */
export interface LlmHint {
  /** Ключ поля формы: `courtName`, `debtors[0].inn`, `mortgageProperties[1].address`. */
  field: string;
  /** Человекочитаемое имя поля для текста подсказки. */
  label: string;
  /** Блок формы, к которому поле относится. */
  block: string;
  /** Что дал обычный разбор. */
  regexValue: string;
  /** Что нашла LLM. Пусто у замечаний о правдоподобии: там сравнивать не с чем. */
  llmValue: string;
  agrees: boolean;
  /**
   * Короткое объяснение, почему значение выглядит неправдоподобным.
   * Есть только у замечаний блока `sanity` — там модель не предлагает
   * альтернативу, а говорит, что значение не похоже на своё поле.
   */
  reason?: string;
}

/** Результат одной проверки поля выбором кандидата. Значение разбора не
 *  перезаписывается: слой отдаёт только исход и готовую пометку. */
export interface LlmCheckResult {
  field: string;
  /** Номер выбранного кандидата, 0 — «ни один», null — слой промолчал. */
  index: number | null;
  /** Значение, которое выбрала модель. */
  value: string | null;
  /** Что стоит в поле по разбору. */
  parsed: string;
  verdict: 'confirmed' | 'different' | 'doubtful' | 'silent' | 'filled';
  logprob: number | null;
  /** Готовая пометка для формы — у 'different' и 'doubtful'. */
  issue: FieldIssue | null;
  /** Готовая запись доверия — у 'confirmed' и 'filled'. */
  quality: { field: string; level: 'high'; reasons: string[]; source: 'llm-check' } | null;
  /** Значение для ПУСТОГО поля — только когда сошлись все пять условий 7.6. */
  fill: { field: string; value: string; reason: string } | null;
  /** Цитаты документа вокруг обоих значений: ими юрист и решает спор. */
  quotes?: { parsed: string; model: string } | null;
  /** Сходится ли объявленный итог с каждым из значений (только суммы). */
  arithmetic?: { parsed: boolean; model: boolean } | null;
}

/** Состояние задачи фоновой проверки полей (GET /llm/checks/{job_id}). */
export interface LlmChecksStatus {
  job_id: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  checksDone: number;
  checksTotal: number;
  /** Поле, которое проверяется прямо сейчас. */
  current?: string | null;
  /** Растёт по одной проверке, а не приходит целиком в конце. */
  results: LlmCheckResult[];
  /** Причина досрочной остановки: бюджет времени или слабая машина. */
  stopped?: string | null;
  error?: string | null;
}

/** Состояние задачи LLM-проверки (GET /llm/hints/{job_id}). */
export interface LlmHintsStatus {
  job_id: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  blocksDone: number;
  blocksTotal: number;
  lastBlock?: string | null;
  /** Растёт по мере готовности блоков, а не приходит целиком в конце. */
  hints: LlmHint[];
  error?: string | null;
}

/** Статус задачи конвертации (GET /convert/status/{job_id}). */
export interface ConvertJobStatus {
  job_id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  /** Человекочитаемая стадия («OCR», «Сборка DOCX», …). */
  stage?: string;
  /** 0..1 — грубые отметки прогресса. */
  progress?: number;
  filename?: string;
  error?: string | null;
  /** Машинный код причины: CANCELLED, INTERRUPTED, OUT_OF_MEMORY и прочие. */
  error_code?: string | null;
  /** Что делать — текст для пользователя, не для разбора. */
  error_hint?: string | null;
  /** Предупреждение, не запрещающее работу (текстовый слой, нехватка памяти). */
  warning?: string | null;
  mode?: 'scan' | 'native';
  /** Доочистка LLM по этому документу уже прогонялась. */
  polished?: boolean;
  polish_fixed?: number | null;
}

/** Строка проверки окружения конвертера (tesseract, модели, память, диск). */
export interface ConvertHealthItem {
  name: string;
  /** Без этого конвертер работать не сможет. */
  critical?: boolean;
  ok: boolean;
  detail?: string;
}

/** Ответ GET /convert/health. Всегда 200 — смотреть надо поле ready. */
export interface ConvertHealthResult {
  ready: boolean;
  items?: ConvertHealthItem[];
  problems?: string[];
  profile?: ConvertProfile;
  /** cold | warming | ready — состояние прогрева моделей. */
  warmup?: string;
}

/** Ответ GET /convert/profile: что определило железо и что применится. */
export interface ConvertProfile {
  profile: 'auto' | 'lean' | 'balanced' | 'full' | string;
  /** Почему выбран такой профиль («рабочая станция: больше 12 ГБ ОЗУ…»). */
  note?: string;
  /** Включать ли доочистку нейросетью по умолчанию: на слабой машине — нет. */
  llm_default?: boolean;
  /** auto — профиль определён железом, иначе выбран пользователем или задан средой. */
  source?: string;
  ocr_workers?: number;
  num_threads?: number;
  cores?: number;
  ram_gb?: number;
  free_gb?: number;
}

/**
 * Ответ GET/POST /convert/settings: что решило железо (auto), что выбрал
 * пользователь (override) и что применится (effective) — старшинство считает
 * конвертер, интерфейс его не повторяет.
 */
export interface ConvertSettings {
  auto?: { profile: string; note?: string };
  override?: { profile: string | null; llm_default: boolean | null };
  effective?: ConvertProfile;
  machine?: { cores?: number; ram_gb?: number; free_gb?: number };
  choices?: string[];
  source?: string;
  /** Профиль задан переменной окружения — выбор пользователя не применится. */
  locked_by_env?: boolean;
  path?: string;
}

/** Что меняем в настройках конвертера (поля необязательны по одному). */
export interface ConvertSettingsPatch {
  profile?: string;
  llm_default?: boolean;
  /** Вернуть дефолт доочистки к «как решит профиль». */
  clear_llm_default?: boolean;
}

/** Ответ POST /convert/cancel: снята из очереди или останавливается на ходу. */
export interface ConvertCancelResult {
  job_id: string;
  state: 'cancelled' | 'cancelling';
}

/** Результат запуска sidecar-процесса конвертера. */
export interface ConverterStartResult {
  message?: string;
  hint?: string;
  code?: string;
  incidentId?: string;
  ok: boolean;
  /** true — сервис уже был запущен снаружи (не наш процесс). */
  external?: boolean;
  error?: string;
}

export interface ConverterProcessStatus {
  running: boolean;
  healthy: boolean;
}

/** Одна строка секции предпросмотра: текст + глобальный индекс в плоском тексте. */
export interface DocxSectionLine {
  text: string;
  index: number;
}

/** Секция посекционного предпросмотра (представление строк extract_text). */
export interface DocxSection {
  id: string;
  title: string;
  lines: DocxSectionLine[];
}

/** Ответ /docx-text: плоский текст + его секционное представление. */
export interface DocxTextResult {
  success: boolean;
  text: string;
  /** Может отсутствовать (не-DOCX/старый бэкенд) — тогда fallback на text. */
  sections?: DocxSection[];
}

/**
 * Контракт моста preload.js → renderer (contextBridge `electronAPI`).
 * Единственная точка правды о том, что доступно во `window.electronAPI`.
 */
export interface ElectronAPI {
  diagnosticsRecord?: (entry: DiagnosticEvent) => Promise<void>;
  diagnosticsSnapshot?: () => Promise<unknown>;
  diagnosticsSave?: (text: string) => Promise<{
    saved: boolean;
    error?: string;
    code?: string;
    hint?: string;
    incidentId?: string;
  }>;
  diagnosticsCopy?: (text: string) => Promise<void | {
    copied: boolean;
    error?: string;
    code?: string;
    hint?: string;
    incidentId?: string;
  }>;
  onDiagnostic?: (callback: (entry: DiagnosticEvent) => void) => () => void;
  isReady: () => boolean;
  selectFile: () => Promise<PickedFile | null>;
  saveFile: (defaultName: string) => Promise<string | null>;
  readFile: (handle: PickedFile) => Promise<Uint8Array>;
  /** `llm` — ставить ли фоновую LLM-проверку; выключатель живёт в настройках. */
  analyzeDocument: (input: File | PickedFile, llm?: boolean) => Promise<AnalysisResult>;
  generateDocument: (req: GenerateDocumentRequest) => Promise<GenerateDocumentResult>;
  getTemplates: () => Promise<unknown>;
  /** Единый реестр банков-кредиторов с бэкенда (GET /banks). */
  getBanks: () => Promise<Bank[]>;
  getGuardianshipOffices: () => Promise<GuardianshipOffice[]>;
  downloadDocument: (documentId: string) => Promise<DownloadResult>;
  downloadAllDocuments: (data: DownloadAllDocumentsRequest) => Promise<DownloadResult>;
  getDownloadPaths: () => Promise<unknown>;
  getExtractedData: () => Promise<ExtractedData | null>;
  toggleDevTools: () => Promise<void> | void;

  // ── Convert-шаг (PDF → OCR-конвертер → предпросмотр → анализ) ──
  /** Анализ уже извлечённого текста (правленого в предпросмотре) — POST /analyze-text. */
  analyzeText: (text: string, pageCount?: number, llm?: boolean) => Promise<AnalysisResult>;
  /** Классификация PDF: скан или нативный. */
  convertAnalyze: (file: File) => Promise<ConvertClassifyResult>;
  converterWarmup: () => Promise<void>;
  /** Конвертация скана (Docling+Tesseract+LLM), возвращает job_id. */
  convertScan: (
    file: File,
    flags?: ConvertScanFlags,
    jobKey?: string,
  ) => Promise<{ job_id: string; reused?: boolean; warning?: string | null }>;
  /** Конвертация нативного PDF (pdf2docx), возвращает job_id. */
  convertNative: (
    file: File,
    jobKey?: string,
  ) => Promise<{ job_id: string; reused?: boolean; warning?: string | null }>;
  /** Поллинг статуса задачи конвертации. */
  convertStatus: (jobId: string) => Promise<ConvertJobStatus>;
  /** Готовность окружения конвертера одним ответом (всегда 200, смотреть ready). */
  convertHealth: () => Promise<ConvertHealthResult>;
  /** Действующий ресурсный профиль и дефолт доочистки. */
  convertProfile: () => Promise<ConvertProfile>;
  /** Настройки конвертера для диалога настроек. */
  convertSettings: () => Promise<ConvertSettings>;
  /** Сохранение выбора пользователя (POST: прокси не пропускает PUT). */
  convertSaveSettings: (patch: ConvertSettingsPatch) => Promise<ConvertSettings>;
  /** Отмена задачи. 200 — снята из очереди, 202 — остановится на ближайшей проверке. */
  convertCancel: (jobId: string) => Promise<ConvertCancelResult>;
  /** Доочистка готового DOCX нейросетью по кнопке; прогресс — обычным статусом. */
  convertPolish: (jobId: string) => Promise<{ job_id: string; status: string }>;
  /** Лог задачи (хвост) — диагностика для кнопки «Подробнее». */
  convertLog: (jobId: string, tail?: number) => Promise<{ job_id: string; text: string }>;
  /** Готовый DOCX задачи (оригинальная вёрстка; «Скачать DOCX»). */
  convertDownload: (jobId: string) => Promise<Blob>;
  /** Текст DOCX тем же экстрактором, что анализ (+ секции для предпросмотра). */
  docxText: (docx: Blob) => Promise<DocxTextResult>;
  /** Вставка правленого текста в оригинальную вёрстку DOCX («Скачать с правками»). */
  docxApplyEdits: (docx: Blob, editedText: string) => Promise<Blob>;
  /** true — процессом конвертера управляет Electron (в браузере он запущен постоянно). */
  converterManaged: boolean;
  /** Запуск sidecar-процесса конвертера (ждёт /health, холодный старт — до минут). */
  converterStart: () => Promise<ConverterStartResult>;
  /** Остановка sidecar-процесса (освобождает память после convert-шага). */
  converterStop: () => Promise<{ ok: boolean }>;
  converterStatus: () => Promise<ConverterProcessStatus>;
  /** Версия приложения (десктоп — app.getVersion(); браузер — VITE_APP_VERSION). */
  getAppVersion: () => Promise<string>;

  // --- Офлайн-обновление с флешки (только десктоп; в браузере отсутствуют) ---
  /** Выбрать папку SberAct-Update на флешке вручную. */
  updatePickSource?: () => Promise<{ ok: boolean; path?: string }>;
  /** Автопоиск папки обновления на съёмных дисках. */
  updateAutoDetect?: () => Promise<{ ok: boolean; path: string | null }>;
  // ── Теневые LLM-подсказки по полям (ипотека) ──
  /** Прогреть модель заранее; «лучшее усилие», ошибки проглатываются. */
  llmWarmup?: () => Promise<void>;
  /** Поставить задачу проверки. Сайдкар поднимает backend сам. */
  llmHintsStart?: (
    rawText: string,
    regex: Record<string, string>,
    mortgageKind?: string,
  ) => Promise<{ job_id: string }>;
  /** Состояние задачи; `hints` растёт по мере готовности блоков. */
  llmHintsStatus?: (jobId: string) => Promise<LlmHintsStatus>;
  /** Отменить задачу — она занимает почти все ядра, бросать её нельзя. */
  llmHintsCancel?: (jobId: string) => Promise<void>;
  /** Состояние фоновой проверки полей; `results` растёт по одной проверке. */
  llmChecksStatus?: (jobId: string) => Promise<LlmChecksStatus>;
  /** Отменить проверку: юрист ушёл к другому документу. */
  llmChecksCancel?: (jobId: string) => Promise<void>;
  journalAppend?: (rows: unknown[]) => Promise<void>;
  journalText?: () => Promise<string>;

  /** Проверить оба канала обновления (app+backend и converter). */
  updateCheck?: (chosenPath?: string) => Promise<UpdateCheckResult>;
  /** Скачать app-обновление в staging electron-updater. */
  updateDownload?: () => Promise<{ ok: boolean; error?: string }>;
  /** Применить: converter-sync + установка/перезапуск. */
  updateApply?: (
    opts: UpdateApplyOptions,
  ) => Promise<{ ok: boolean; restarting?: boolean; error?: string }>;
  /** Прогресс скачивания app-обновления. Возвращает функцию отписки. */
  onUpdateProgress?: (cb: (p: UpdateDownloadProgress) => void) => () => void;
  /** Прогресс копирования файлов конвертера. Возвращает функцию отписки. */
  onConverterProgress?: (cb: (p: { done: number; total: number }) => void) => () => void;
  /** Ошибки апдейтера. Возвращает функцию отписки. */
  onUpdateError?: (cb: (message: string) => void) => () => void;
}

/** Состояние одного канала обновления (app или converter). */
export interface UpdateChannelState {
  status?: 'not_in_package' | 'update_available' | 'matches_package';
  installed?: boolean;
  available: boolean;
  version?: string | null;
  currentVersion?: string | null;
  installedVersion?: string | null;
  filesChanged?: number;
  filesMissing?: number;
  replacementFiles?: number;
  replacementBytes?: number;
  removedBytes?: number;
  manifestRecorded?: boolean;
  warning?: string | null;
  filesDeleted?: number;
  bytes?: number;
  error?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  error?: string;
  source?: string;
  app: UpdateChannelState;
  converter: UpdateChannelState;
}

export interface UpdateApplyOptions {
  appDownloaded: boolean;
}

export interface UpdateDownloadProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
    /** Фолбэк-функция открытия DevTools из консоли (preload). */
    openDevTools?: () => void;
  }
}

/** Доступен ли настоящий мост Electron (десктоп). В браузере — false. */
export const hasElectronAPI = (): boolean => typeof window !== 'undefined' && !!window.electronAPI;

/**
 * Возвращает типизированный `electronAPI` или кидает понятную ошибку, если мост
 * не инициализирован. Только для электрон-специфичных вещей.
 */
export const getElectronAPI = (): ElectronAPI => {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) {
    throw new AppError({
      kind: 'unknown',
      userMessage: 'Это действие доступно только в установленной программе.',
      detail: 'Мост Electron не инициализирован',
    });
  }
  return api;
};

/**
 * Активный API документа: мост Electron (десктоп) либо веб-адаптер на fetch
 * (браузер). Единая точка для операций, которые должны работать в обоих режимах.
 */
/**
 * Мост Electron поверх общей реализации: HTTP-ручки живут в одном месте
 * (`webApi` через канал main), а мост добавляет то, что умеет только десктоп —
 * диалоги, сохранение файлов, жизненный цикл конвертера и обновление.
 */
let merged: { bridge: Partial<ElectronAPI>; api: ElectronAPI } | null = null;

export const getApi = (): ElectronAPI => {
  const bridge = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!bridge) return webApi;
  if (!merged || merged.bridge !== bridge) {
    merged = { bridge, api: { ...webApi, ...bridge } as ElectronAPI };
  }
  return merged.api;
};

// ── Тонкие обёртки: единый вход для компонентов (работают и в Electron, и в браузере) ──

export const analyzeDocument = (input: File | PickedFile): Promise<AnalysisResult> =>
  guarded('Не удалось проанализировать документ.', () =>
    getApi().analyzeDocument(input, isLlmHintsEnabled()),
  );

export const generateDocument = (req: GenerateDocumentRequest): Promise<GenerateDocumentResult> =>
  guarded('Не удалось сформировать документы.', () => getApi().generateDocument(req));

export const downloadDocument = (documentId: string): Promise<DownloadResult> =>
  guarded('Не удалось сохранить документ.', () => getApi().downloadDocument(documentId));

export const downloadAllDocuments = (data: DownloadAllDocumentsRequest): Promise<DownloadResult> =>
  guarded('Не удалось сохранить архив.', () => getApi().downloadAllDocuments(data));

export const getExtractedData = (): Promise<ExtractedData | null> =>
  guarded('Не удалось выполнить действие.', () => getApi().getExtractedData());

export const selectFile = (): Promise<PickedFile | null> =>
  guarded('Не удалось выбрать файл.', () => getApi().selectFile());

export const getBanks = (): Promise<Bank[]> =>
  guarded('Не удалось получить список кредиторов.', () => getApi().getBanks());

export const getGuardianshipOffices = (): Promise<GuardianshipOffice[]> =>
  guarded('Не удалось получить список органов опеки.', () => getApi().getGuardianshipOffices());

// ── Convert-шаг ──

export const analyzeText = (text: string, pageCount?: number): Promise<AnalysisResult> =>
  guarded('Не удалось проанализировать текст.', () =>
    getApi().analyzeText(text, pageCount, isLlmHintsEnabled()),
  );

export const convertAnalyze = (file: File): Promise<ConvertClassifyResult> =>
  guarded('Не удалось проверить PDF.', () => getApi().convertAnalyze(file));

export const converterWarmup = (): Promise<void> =>
  guarded('Не удалось подготовить конвертер.', () => getApi().converterWarmup());

export const convertScan = (
  file: File,
  flags?: ConvertScanFlags,
  jobKey?: string,
): Promise<{ job_id: string; reused?: boolean; warning?: string | null }> =>
  guarded('Не удалось начать распознавание PDF.', () => getApi().convertScan(file, flags, jobKey));

export const convertNative = (
  file: File,
  jobKey?: string,
): Promise<{ job_id: string; reused?: boolean; warning?: string | null }> =>
  guarded('Не удалось преобразовать PDF.', () => getApi().convertNative(file, jobKey));

export const convertStatus = (jobId: string): Promise<ConvertJobStatus> =>
  guarded('Не удалось получить состояние конвертации.', () => getApi().convertStatus(jobId));

export const convertHealth = (): Promise<ConvertHealthResult> =>
  guarded('Не удалось проверить компоненты конвертера.', () => getApi().convertHealth());

export const convertProfile = (): Promise<ConvertProfile> =>
  guarded('Не удалось выполнить действие.', () => getApi().convertProfile());

export const convertSettings = (): Promise<ConvertSettings> =>
  guarded('Не удалось получить настройки конвертера.', () => getApi().convertSettings());

export const convertSaveSettings = (patch: ConvertSettingsPatch): Promise<ConvertSettings> =>
  guarded('Не удалось сохранить настройки конвертера.', () => getApi().convertSaveSettings(patch));

export const convertCancel = (jobId: string): Promise<ConvertCancelResult> =>
  guarded('Не удалось отменить конвертацию.', () => getApi().convertCancel(jobId));

export const convertPolish = (jobId: string): Promise<{ job_id: string; status: string }> =>
  guarded('Не удалось запустить доочистку документа.', () => getApi().convertPolish(jobId));

export const convertLog = (
  jobId: string,
  tail?: number,
): Promise<{ job_id: string; text: string }> =>
  guarded('Не удалось прочитать журнал конвертации.', () => getApi().convertLog(jobId, tail));

export const convertDownload = (jobId: string): Promise<Blob> =>
  guarded('Не удалось получить результат конвертации.', () => getApi().convertDownload(jobId));

export const docxText = (docx: Blob): Promise<DocxTextResult> =>
  guarded('Не удалось прочитать текст документа.', () => getApi().docxText(docx));

export const docxApplyEdits = (docx: Blob, editedText: string): Promise<Blob> =>
  guarded('Не удалось сохранить правки документа.', () =>
    getApi().docxApplyEdits(docx, editedText),
  );

/** true — UI может (и должен) управлять процессом конвертера (десктоп). */
export const isConverterManaged = (): boolean => getApi().converterManaged;

// Жизненный цикл конвертера — ВСЕГДА через backend, а не через мост Electron.
// Раньше в Electron он шёл по IPC в ManagedService (main.js), и владелец процесса
// расходился с тем, кто видит активность: конвертация идёт fetch'ем в backend мимо
// Electron, поэтому сторож простоя (CONVERTER_IDLE_TIMEOUT_S) не мог погасить
// процесс, запущенный не им, — конвертер держал ~3.5 ГБ до закрытия приложения.
// Единый владелец = backend: один код старта/остановки/простоя на оба режима.
export const converterStart = (): Promise<ConverterStartResult> =>
  guarded('Не удалось запустить конвертер.', () => webApi.converterStart());

export const converterStop = (): Promise<{ ok: boolean }> =>
  guarded('Не удалось остановить конвертер.', () => webApi.converterStop());

export const converterStatus = (): Promise<ConverterProcessStatus> =>
  guarded('Не удалось проверить конвертер.', () => webApi.converterStatus());

// ── Теневые LLM-подсказки ──
// Тоже всегда через webApi, по той же причине, что и конвертер: жизненным
// циклом сайдкара владеет backend, а не интерфейс.
export const llmWarmup = (): Promise<void> => webApi.llmWarmup!();

export const llmHintsStart = (
  rawText: string,
  regex: Record<string, string>,
  mortgageKind?: string,
): Promise<{ job_id: string }> => webApi.llmHintsStart!(rawText, regex, mortgageKind);

export const llmHintsStatus = (jobId: string): Promise<LlmHintsStatus> =>
  webApi.llmHintsStatus!(jobId);

export const llmHintsCancel = (jobId: string): Promise<void> => webApi.llmHintsCancel!(jobId);

export const llmChecksStatus = (jobId: string): Promise<LlmChecksStatus> =>
  webApi.llmChecksStatus!(jobId);

export const llmChecksCancel = (jobId: string): Promise<void> => webApi.llmChecksCancel!(jobId);

/** Журнал правок: пишется локально при генерации, наружу не уходит (7.13). */
export const journalAppend = (rows: unknown[]): Promise<void> => webApi.journalAppend!(rows);

export const journalText = (): Promise<string> => webApi.journalText!();

/** Версия приложения (десктоп — из main-процесса; браузер — VITE_APP_VERSION). */
export const getAppVersion = (): Promise<string> =>
  guarded('Не удалось выполнить действие.', () => getApi().getAppVersion());

// ── Офлайн-обновление с флешки (только десктоп) ──
export const updateCheck = (chosenPath?: string): Promise<UpdateCheckResult> =>
  getElectronAPI().updateCheck!(chosenPath);
export const updatePickSource = (): Promise<{ ok: boolean; path?: string }> =>
  getElectronAPI().updatePickSource!();
export const updateAutoDetect = (): Promise<{ ok: boolean; path: string | null }> =>
  getElectronAPI().updateAutoDetect!();
export const updateDownload = (): Promise<{ ok: boolean; error?: string }> =>
  getElectronAPI().updateDownload!();
export const updateApply = (
  opts: UpdateApplyOptions,
): Promise<{ ok: boolean; restarting?: boolean; error?: string }> =>
  getElectronAPI().updateApply!(opts);
export const onUpdateProgress = (cb: (p: UpdateDownloadProgress) => void): (() => void) =>
  getElectronAPI().onUpdateProgress!(cb);
export const onConverterProgress = (
  cb: (p: { done: number; total: number }) => void,
): (() => void) => getElectronAPI().onConverterProgress!(cb);
export const onUpdateError = (cb: (message: string) => void): (() => void) =>
  getElectronAPI().onUpdateError!(cb);

/** Переключение DevTools с фолбэком на глобальную openDevTools (как было в App). */
export const toggleDevTools = (): void => {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (api && typeof api.toggleDevTools === 'function') {
    void api.toggleDevTools();
  } else if (typeof window !== 'undefined' && typeof window.openDevTools === 'function') {
    window.openDevTools();
  } else {
    log.warn('Консоль разработчика недоступна в этой сборке.', 'Открытие DevTools');
  }
};
