// Ход конвертации и ожидания: подъём конвертера, классификация, распознавание,
// анализ. Все четыре фазы — одно ожидание для юриста, поэтому лежат рядом.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material';
import type { ConvertFlowApi, ConvertPhase } from '@features/convert';

const Ожидание: React.FC<React.PropsWithChildren<{ title: string }>> = ({ title, children }) => (
  <Box sx={{ textAlign: 'center', py: 3 }}>
    <CircularProgress sx={{ mb: 1 }} />
    <Typography variant="body1">{title}</Typography>
    {children}
  </Box>
);

export const ConvertProgress: React.FC<{ flow: ConvertFlowApi; phase: ConvertPhase }> = ({
  flow,
  phase,
}) => {
  const { job, stage, notice } = flow;

  if (phase === 'starting') {
    return (
      <Ожидание title="Запускаем конвертер…">
        <Typography variant="body2" color="text.secondary">
          Первый запуск загружает модель распознавания — это может занять до минуты
        </Typography>
      </Ожидание>
    );
  }

  if (phase === 'classify') return <Ожидание title="Определяем тип PDF…" />;
  if (phase === 'analyzing') return <Ожидание title="Анализируем документ…" />;

  return (
    <Box sx={{ py: 2 }}>
      <Typography variant="body1" sx={{ mb: 1 }}>
        Конвертируем документ…
      </Typography>
      <LinearProgress
        variant={job.progress > 0 ? 'determinate' : 'indeterminate'}
        value={Math.round(job.progress * 100)}
        sx={{ mb: 1 }}
      />
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
          {stage || 'Распознавание может занять несколько минут'}
        </Typography>
        <Button size="small" onClick={job.cancel} disabled={job.cancelState === 'stopping'}>
          {job.cancelState === 'stopping' ? 'Останавливаем…' : 'Отменить'}
        </Button>
      </Stack>
      {notice && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {notice}
        </Alert>
      )}
    </Box>
  );
};
