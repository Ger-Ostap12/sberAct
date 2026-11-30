import React from 'react';
import { Box, LinearProgress, Typography } from '@mui/material';
import { useLlmChecksContext } from '../lib/LlmChecksContext';
import { fieldLabel } from './FieldIssuesPanel';

/**
 * Строка хода проверки: «проверено N из M» и поле, которое считается сейчас.
 *
 * Без неё фоновая работа выглядит зависанием: юрист не знает, идёт ли проверка
 * вообще и дойдёт ли она до поля, на которое он смотрит. Форма при этом ничего
 * не ждёт — строка только показывает ход.
 */

const LlmChecksProgress: React.FC = () => {
  const { running, checksDone, checksTotal, current } = useLlmChecksContext();
  if (!running || !checksTotal) return null;

  const доля = Math.min(100, Math.round((checksDone / checksTotal) * 100));
  return (
    <Box sx={{ mb: 2 }} data-testid="llm-checks-progress">
      <Typography variant="caption" color="text.secondary">
        Независимая проверка полей: {checksDone} из {checksTotal}
        {current ? ` — ${fieldLabel(current)}` : ''}
      </Typography>
      <LinearProgress variant="determinate" value={доля} sx={{ mt: 0.5, height: 4 }} />
    </Box>
  );
};

export default LlmChecksProgress;
