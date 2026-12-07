// Фасад транспорта: наружу модуль виден только отсюда.
export type { AppErrorKind, AppFailure } from './appError';
export {
  AppError,
  isAppError,
  toAppError,
  toAppFailure,
  responseError,
  networkError,
  OFFLINE_TEXT,
} from './appError';
export { fetchBackend, fileNameFromResponse, resetLiveBase } from './transport';
// Описание моста Electron и формы запросов бэкенда.
export type * from './contract';
// Реализация ручек для окна (мост в main либо прямой fetch в браузере).
export { webApi, getBackendDiagnostics } from './webApi';
