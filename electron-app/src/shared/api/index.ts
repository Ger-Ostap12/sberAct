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
