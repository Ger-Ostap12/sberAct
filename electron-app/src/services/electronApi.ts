import { guarded } from '@shared/lib';
import { log } from '@shared/lib';
import type { DiagnosticEvent } from '@shared/lib';
import { AppError } from '@shared/api';
import type { AnalysisResult, ExtractedData } from '../types';
import type { Bank, GuardianshipOffice } from '@shared/constants';
import { webApi } from './webApi';
import { isLlmHintsEnabled } from '@shared/lib';
import type {
  ConvertCancelResult,
  ConvertClassifyResult,
  ConvertHealthResult,
  ConvertJobStatus,
  ConvertProfile,
  ConvertScanFlags,
  ConvertSettings,
  ConvertSettingsPatch,
  ConverterProcessStatus,
  ConverterStartResult,
  DocxTextResult,
  DownloadAllDocumentsRequest,
  DownloadResult,
  ElectronAPI,
  GenerateDocumentRequest,
  GenerateDocumentResult,
  LlmChecksStatus,
  LlmHintsStatus,
  PickedFile,
  UpdateApplyOptions,
  UpdateCheckResult,
  UpdateChannelState,
  UpdateDownloadProgress,
} from './contract';

// Описания контракта живут в contract.ts и видны отсюда как раньше.
export type * from './contract';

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
