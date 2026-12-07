// Доступ к мосту Electron и операции, которые умеет только десктоп.

import { guarded } from '@shared/lib';
import { log } from '@shared/lib';

import { AppError } from '@shared/api';

import { webApi } from '@shared/api';

import type {
  ElectronAPI,
  PickedFile,
  UpdateApplyOptions,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from '@shared/api';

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

export const selectFile = (): Promise<PickedFile | null> =>
  guarded('Не удалось выбрать файл.', () => getApi().selectFile());

/** Версия приложения (десктоп — из main-процесса; браузер — VITE_APP_VERSION). */
export const getAppVersion = (): Promise<string> =>
  guarded('Не удалось выполнить действие.', () => getApi().getAppVersion());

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
