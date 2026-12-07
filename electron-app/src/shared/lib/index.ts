// Фасад утилит: снаружи они берутся только отсюда.
export * from './amount';
export * from './banks';
export * from './collateral';
export * from './courts';
export * from './dates';
export * from './deathCertificate';
export * from './diagnostics';
export * from './fieldLabels';
export * from './jobKey';
export * from './judges';
export * from './log';
export * from './settingsStore';
export * from './validators';
// Форма записи журнала объявлена в контракте моста: она ходит через IPC.
export type { DiagnosticEvent } from '@shared/api';
