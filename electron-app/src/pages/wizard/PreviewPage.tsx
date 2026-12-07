// Шаг «Предпросмотр»: что будет сформировано, генерация и скачивание.
// Экран грузится отдельным куском: до выбора актов он не нужен.
import React, { Suspense, lazy } from 'react';
import { ScreenLoading } from '@shared/components';
import type { TemplateType } from '@shared/api';
import type { DocumentData, ExtractedData } from '@entities/document';

const DocumentPreview = lazy(() =>
  import('@widgets/preview').then((модуль) => ({ default: модуль.DocumentPreview })),
);

interface Props {
  extractedData: ExtractedData;
  /** Разбор ДО правок юриста — для журнала правок. */
  parsedSnapshot: ExtractedData | null;
  documentData: DocumentData | null;
  selectedTemplate: TemplateType;
  onDocumentGenerated: (documentPath: string) => void;
  onBack: () => void;
  onNewDocument: () => void;
}

export const PreviewPage: React.FC<Props> = ({
  extractedData,
  parsedSnapshot,
  documentData,
  selectedTemplate,
  onDocumentGenerated,
  onBack,
  onNewDocument,
}) => (
  <Suspense fallback={<ScreenLoading title="Загружаем предпросмотр…" />}>
    <DocumentPreview
      extractedData={extractedData}
      parsedSnapshot={parsedSnapshot || undefined}
      documentName={documentData?.fileName}
      selectedTemplate={selectedTemplate}
      onDocumentGenerated={onDocumentGenerated}
      onBack={onBack}
      onNewDocument={onNewDocument}
    />
  </Suspense>
);
