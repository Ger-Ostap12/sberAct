import type { BackendFailure } from '../../shared/lib/convertErrors';
// Локальные типы страницы предпросмотра/генерации.

/** Нормализованное состояние результата генерации (camelCase для UI). */
export interface GenerationState {
  success: boolean;
  documentId?: string | undefined;
  documentPath?: string | undefined;
  documents?: Record<string, unknown> | undefined;
  documentIds?: string[] | undefined;
  count?: number | undefined;
  error?: string | undefined;
  failure?: BackendFailure | undefined;
  /** Выбранные акты, которые сгенерировать не удалось (нет шаблона/ветки маппинга). */
  warnings?: string[] | undefined;
}

export interface DownloadMessage {
  type: 'success' | 'error';
  text: string;
}
