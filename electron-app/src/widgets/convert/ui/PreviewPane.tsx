// Предпросмотр: слева исходный PDF, справа распознанный текст с правкой.
// Юрист сверяет глазами, поэтому панели стоят рядом и занимают всё окно.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import NextIcon from '@mui/icons-material/NavigateNext';
import type { ConvertFlowApi } from '@features/convert';
import PdfPanel from './PdfPanel';
import { TextPane } from './TextPane';

export const PreviewPane: React.FC<{ flow: ConvertFlowApi; file: File }> = ({ flow, file }) => {
  const { job, error, notice, stage } = flow;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 130px)' }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center' }}>
        <Typography variant="h6" sx={{ flexGrow: 1 }}>
          Проверьте распознанный текст{' '}
          <Typography component="span" variant="body2" color="text.secondary">
            (слева — исходный PDF, справа — текст с возможностью правки)
          </Typography>
        </Typography>
        {/* Только для скана и только если доочистка ещё не прогонялась. */}
        {job.jobInfo?.mode === 'scan' && job.jobInfo?.polished === false && (
          <Button size="small" onClick={job.askPolish} disabled={job.polishing}>
            {job.polishing ? 'Доочищаем…' : 'Доочистить текст'}
          </Button>
        )}
        <Button size="small" startIcon={<DownloadIcon />} onClick={flow.downloadOriginal}>
          Скачать DOCX
        </Button>
        <Button size="small" startIcon={<DownloadIcon />} onClick={flow.downloadEdited}>
          Скачать с правками
        </Button>
        <Button size="small" onClick={flow.back}>
          Назад
        </Button>
        <Button variant="contained" endIcon={<NextIcon />} onClick={flow.next}>
          Далее
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {error.userMessage}
          {error.hint && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {error.hint}
            </Typography>
          )}
        </Alert>
      )}
      {notice && (
        <Alert severity="info" sx={{ mb: 1 }} onClose={() => flow.setNotice(null)}>
          {notice}
        </Alert>
      )}
      {job.polishing && (
        <Box sx={{ mb: 1 }}>
          <LinearProgress />
          <Typography variant="body2" color="text.secondary">
            {stage || 'Доочистка текста нейросетью…'}
          </Typography>
        </Box>
      )}

      {/* Доочистка перезаписывает текст: о несохранённых правках предупреждаем. */}
      <Dialog open={job.confirmPolish} onClose={() => job.setConfirmPolish(false)}>
        <DialogTitle>Доочистить текст?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Нейросеть перепроверит распознанный текст и заменит его целиком — ваши правки в этом
            окне потеряются. Скачанные файлы не меняются.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => job.setConfirmPolish(false)}>Отмена</Button>
          <Button variant="contained" onClick={job.runPolish}>
            Доочистить
          </Button>
        </DialogActions>
      </Dialog>

      <Box sx={{ display: 'flex', gap: 1, flexGrow: 1, minHeight: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <PdfPanel file={file} />
        </Box>
        <TextPane sections={job.sections} text={job.editedText} onChange={job.setEditedText} />
      </Box>
    </Box>
  );
};
