// Запросы по судебным актам: генерация и выгрузка.

import { guarded } from '@shared/lib';
import { getApi } from '@shared/desktop';
import type {
  DownloadAllDocumentsRequest,
  DownloadResult,
  GenerateDocumentRequest,
  GenerateDocumentResult,
} from '@shared/api';

export const generateDocument = (req: GenerateDocumentRequest): Promise<GenerateDocumentResult> =>
  guarded('Не удалось сформировать документы.', () => getApi().generateDocument(req));

export const downloadDocument = (documentId: string): Promise<DownloadResult> =>
  guarded('Не удалось сохранить документ.', () => getApi().downloadDocument(documentId));

export const downloadAllDocuments = (data: DownloadAllDocumentsRequest): Promise<DownloadResult> =>
  guarded('Не удалось сохранить архив.', () => getApi().downloadAllDocuments(data));
