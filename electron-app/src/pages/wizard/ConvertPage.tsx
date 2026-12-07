// Шаг «Конвертация»: распознавание PDF и правка текста перед анализом.
import React from 'react';
import { ConvertScreen } from '@widgets/convert';
import type { AnalysisResult } from '@shared/api';

interface Props {
  file: File;
  onComplete: (result: AnalysisResult) => void;
  onBack: () => void;
}

export const ConvertPage: React.FC<Props> = ({ file, onComplete, onBack }) => (
  <ConvertScreen file={file} onComplete={onComplete} onBack={onBack} />
);
