// Запросы конвертации PDF и правки готового DOCX.

import { guarded } from '@shared/lib';
import { webApi } from '@shared/api';
import { getApi } from '@shared/desktop';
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
} from '@shared/api';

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
