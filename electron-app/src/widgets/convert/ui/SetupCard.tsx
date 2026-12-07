// Выбор режима конвертации: рекомендация по типу PDF, готовность окружения и
// настройки распознавания.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormGroup,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import ConvertIcon from '@mui/icons-material/AutoFixHigh';
import SkipIcon from '@mui/icons-material/SkipNext';
import {
  SCAN_FLAG_DEFS,
  flagChecked,
  flagFromCheckbox,
  type ConvertFlowApi,
  type ConvertMode,
} from '@features/convert';

export const SetupCard: React.FC<{ flow: ConvertFlowApi }> = ({ flow }) => {
  const { boot, job, mode, notice } = flow;
  const { health, healthBusy, detectedMode, detectReason, scanFlags, setScanFlags } = boot;

  return (
    <Stack spacing={2}>
      {notice && <Alert severity="info">{notice}</Alert>}

      {/* Окружение не готово: показываем, чего не хватает, до того как юрист
          потратит минуту на распознавание. */}
      {health && health.ready === false && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={boot.recheckHealth} disabled={healthBusy}>
              {healthBusy ? 'Проверяем…' : 'Проверить снова'}
            </Button>
          }
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Конвертер не готов к работе
          </Typography>
          {(health.problems || []).map((problem) => (
            <Typography key={problem} variant="body2">
              {problem}
            </Typography>
          ))}
          {(health.items || [])
            .filter((item) => item.critical && !item.ok)
            .map((item) => (
              <Typography key={item.name} variant="body2" color="text.secondary">
                {item.name}: {item.detail || 'недоступно'}
              </Typography>
            ))}
        </Alert>
      )}

      {detectedMode && (
        <Alert severity="info">
          {detectReason ||
            (detectedMode === 'scan'
              ? 'Похоже, это скан (без текстового слоя) — рекомендуем режим «Скан (OCR)».'
              : 'В PDF есть текстовый слой — подойдёт быстрый режим «Нативный PDF».')}
        </Alert>
      )}

      <Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Режим конвертации:
        </Typography>
        <ToggleButtonGroup
          exclusive
          value={mode}
          onChange={(_, value: ConvertMode | null) => value && flow.setMode(value)}
          size="small"
        >
          <ToggleButton value="scan">Скан (OCR)</ToggleButton>
          <ToggleButton value="native">Нативный PDF</ToggleButton>
        </ToggleButtonGroup>
      </Box>

      {mode === 'scan' && (
        <Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
            Настройки распознавания:
          </Typography>
          <FormGroup>
            {SCAN_FLAG_DEFS.map((def) => (
              <Tooltip key={def.key} title={def.desc} placement="right" arrow>
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={flagChecked(scanFlags, def)}
                      onChange={(e) =>
                        setScanFlags((prev) => ({
                          ...prev,
                          [def.key]: flagFromCheckbox(def, e.target.checked),
                        }))
                      }
                    />
                  }
                  label={<Typography variant="body2">{def.title}</Typography>}
                />
              </Tooltip>
            ))}
          </FormGroup>
        </Box>
      )}

      <Stack direction="row" spacing={1}>
        <Button variant="contained" startIcon={<ConvertIcon />} onClick={job.start}>
          Конвертировать
        </Button>
        <Button startIcon={<SkipIcon />} onClick={flow.skip}>
          Пропустить конвертацию
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={flow.back}>Назад</Button>
      </Stack>
    </Stack>
  );
};
