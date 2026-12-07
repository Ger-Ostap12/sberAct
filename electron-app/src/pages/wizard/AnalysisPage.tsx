// Шаг «Анализ»: рабочее место юриста — поля разбора и выбор актов.
import React from 'react';
import { DocumentAnalysis } from '@widgets/document-analysis';
import type { DocumentData, ExtractedData } from '@entities/document';

interface Props {
  documentData: DocumentData;
  extractedData: ExtractedData | null;
  /** Номер фоновой проверки полей: её поставил бэкенд при анализе. */
  llmCheckJobId: string | undefined;
  mode: 'bankruptcy' | 'mortgage';
  onComplete: (data: ExtractedData) => void;
  onBack: () => void;
  onMainMenu: () => void;
}

export const AnalysisPage: React.FC<Props> = ({
  documentData,
  extractedData,
  llmCheckJobId,
  mode,
  onComplete,
  onBack,
  onMainMenu,
}) => (
  <DocumentAnalysis
    documentData={documentData}
    extractedData={extractedData || undefined}
    llmCheckJobId={llmCheckJobId}
    mode={mode}
    onAnalysisComplete={onComplete}
    onBack={onBack}
    onMainMenu={onMainMenu}
  />
);
