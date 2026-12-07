// Шаг «Загрузка»: выбор заявления или PDF под конвертацию.
import React from 'react';
import { DocumentUpload } from '@features/upload';
import type { AnalysisResult } from '@shared/api';
import type { DocumentData } from '@entities/document';

interface Props {
  onDocumentUploaded: (data: DocumentData, analysisResult?: AnalysisResult) => void;
  onPdfSelected: (file: File) => void;
}

export const UploadPage: React.FC<Props> = ({ onDocumentUploaded, onPdfSelected }) => (
  <DocumentUpload onDocumentUploaded={onDocumentUploaded} onPdfSelected={onPdfSelected} />
);
