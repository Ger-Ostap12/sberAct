// Шаг «Предпросмотр»: что будет сформировано, генерация и скачивание.
import React from 'react';
import { DocumentPreview } from '@widgets/preview';
import type { TemplateType } from '@shared/api';
import type { DocumentData, ExtractedData } from '@entities/document';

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
  <DocumentPreview
    extractedData={extractedData}
    parsedSnapshot={parsedSnapshot || undefined}
    documentName={documentData?.fileName}
    selectedTemplate={selectedTemplate}
    onDocumentGenerated={onDocumentGenerated}
    onBack={onBack}
    onNewDocument={onNewDocument}
  />
);
