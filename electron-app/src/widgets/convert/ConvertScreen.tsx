// Шаг конвертации: PDF → OCR-конвертер (сайдкар) → правка распознанного ТЕКСТА
// (того же, что уходит в анализ) → «Далее» (/analyze-text). «Скачать DOCX» —
// оригинальная вёрстка конвертера, «Скачать с правками» — вёрстка с правками
// юриста (/docx-apply-edits).
import React from 'react';
import { Box, Card, CardContent, Typography } from '@mui/material';
import type { AnalysisResult } from '@shared/api';
import { useConvertFlow } from '@features/convert';
import { ConvertError } from './ui/ConvertError';
import { ConvertProgress } from './ui/ConvertProgress';
import { PreviewPane } from './ui/PreviewPane';
import { SetupCard } from './ui/SetupCard';

interface ConvertScreenProps {
  /** Загруженный пользователем PDF. */
  file: File;
  /** Анализ завершён (правленый текст или путь «пропустить конвертацию»). */
  onComplete: (result: AnalysisResult) => void;
  /** Возврат на загрузку. */
  onBack: () => void;
}

const ConvertScreen: React.FC<ConvertScreenProps> = ({ file, onComplete, onBack }) => {
  const flow = useConvertFlow({ file, onComplete, onBack });
  const { phase } = flow;

  if (phase === 'preview' && flow.job.docxBlob) {
    return <PreviewPane flow={flow} file={file} />;
  }

  return (
    <Box sx={{ maxWidth: 700, mx: 'auto' }}>
      <Typography variant="h4" component="h1" gutterBottom align="center" sx={{ mb: 3 }}>
        Конвертация PDF
      </Typography>

      <Card>
        <CardContent>
          <Typography variant="body1" sx={{ mb: 2 }}>
            Файл: <strong>{file.name}</strong>{' '}
            <Typography component="span" variant="body2" color="text.secondary">
              ({(file.size / 1024 / 1024).toFixed(2)} MB)
            </Typography>
          </Typography>

          {phase === 'ready' && <SetupCard flow={flow} />}
          {phase === 'error' && <ConvertError flow={flow} />}
          {(phase === 'starting' ||
            phase === 'classify' ||
            phase === 'converting' ||
            phase === 'analyzing') && <ConvertProgress flow={flow} phase={phase} />}
        </CardContent>
      </Card>
    </Box>
  );
};

export default ConvertScreen;
