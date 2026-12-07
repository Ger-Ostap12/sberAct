// Готовый документ задачи: DOCX и его текст. Текст берём с бэкенда тем же
// экстрактором, что и анализ, — иначе юрист правит не то, что уйдёт в разбор.
import { convertDownload, docxText } from '@entities/converter';
import type { DocxSection } from '@shared/api';

export interface JobResult {
  blob: Blob;
  text: string;
  sections: DocxSection[];
}

export async function fetchJobResult(jobId: string): Promise<JobResult> {
  const blob = await convertDownload(jobId);
  const extracted = await docxText(blob);
  return { blob, text: extracted.text || '', sections: extracted.sections || [] };
}
