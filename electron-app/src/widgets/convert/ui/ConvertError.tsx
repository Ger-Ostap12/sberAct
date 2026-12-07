// Отказ конвертации: что случилось, чем продолжить и лог задачи для разбора.
import React from 'react';
import { Alert, Box, Button, Collapse, Stack } from '@mui/material';
import SkipIcon from '@mui/icons-material/SkipNext';
import { ErrorNotice } from '@shared/components';
import type { ConvertFlowApi } from '@features/convert';

export const ConvertError: React.FC<{ flow: ConvertFlowApi }> = ({ flow }) => {
  const { job, error } = flow;
  return (
    <Stack spacing={2}>
      <Alert severity="error">
        <ErrorNotice error={error || 'Не удалось выполнить конвертацию.'} />
      </Alert>
      <Stack direction="row" spacing={1}>
        <Button variant="contained" onClick={job.start}>
          Повторить
        </Button>
        {job.jobId && (
          <Button onClick={job.showLog} disabled={job.logBusy}>
            {job.logBusy ? 'Читаем…' : 'Подробнее'}
          </Button>
        )}
        <Button startIcon={<SkipIcon />} onClick={flow.skip}>
          Пропустить конвертацию
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={flow.back}>Назад</Button>
      </Stack>
      {/* Лог задачи: что именно делал конвертер перед сбоем. */}
      <Collapse in={Boolean(job.log)} unmountOnExit>
        <Box
          data-testid="job-log"
          sx={{
            maxHeight: 240,
            overflow: 'auto',
            backgroundColor: 'grey.100',
            p: 1,
            fontFamily: 'Consolas, "Courier New", monospace',
            fontSize: '0.75rem',
            whiteSpace: 'pre-wrap',
          }}
        >
          {job.log}
        </Box>
      </Collapse>
    </Stack>
  );
};
