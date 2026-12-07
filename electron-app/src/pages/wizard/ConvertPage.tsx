// Шаг «Конвертация»: распознавание PDF и правка текста перед анализом.
// Экран грузится отдельным куском: вместе с ним приезжает pdfjs, а на шаге
// загрузки документа он не нужен.
import React, { Suspense, lazy } from 'react';
import { ScreenLoading } from '@shared/components';
import type { AnalysisResult } from '@shared/api';

const ConvertScreen = lazy(() =>
  import('@widgets/convert').then((модуль) => ({ default: модуль.ConvertScreen })),
);

interface Props {
  file: File;
  onComplete: (result: AnalysisResult) => void;
  onBack: () => void;
}

export const ConvertPage: React.FC<Props> = ({ file, onComplete, onBack }) => (
  <Suspense fallback={<ScreenLoading title="Загружаем распознавание…" />}>
    <ConvertScreen file={file} onComplete={onComplete} onBack={onBack} />
  </Suspense>
);
