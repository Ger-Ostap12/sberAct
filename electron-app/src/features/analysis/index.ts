// Фасад модуля: снаружи модуль виден только отсюда.
export { default as DocumentAnalysis } from './DocumentAnalysis';
export * from './lib/LlmChecksContext';
export * from './lib/LlmHintsContext';
export { default as FieldIssuesPanel } from './sections/FieldIssuesPanel';
export * from './sections/FieldIssuesPanel';
