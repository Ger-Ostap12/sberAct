import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  FormControlLabel,
  Switch,
  Typography,
  Box,
} from '@mui/material';
import { isLlmHintsEnabled, setLlmHintsEnabled } from './settingsStore';
import ConverterSettings from './ConverterSettings';
import { journalText } from '../../services/electronApi';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Настройки приложения. Пока одна — выключатель LLM-проверки.
 *
 * Выключатель нужен именно как выключатель НАГРУЗКИ, а не как скрытие
 * интерфейса: при выключенной настройке задача не создаётся вообще и сайдкар
 * с моделью не поднимается. На слабой машине это разница между «работает» и
 * «всё подтормаживает пару минут».
 */
const SettingsDialog: React.FC<SettingsDialogProps> = ({ open, onClose }) => {
  const [llmEnabled, setLlm] = useState(true);

  // Читаем при каждом открытии: настройка могла измениться в другом окне.
  useEffect(() => {
    if (open) setLlm(isLlmHintsEnabled());
  }, [open]);

  const [ошибка, setОшибка] = useState('');

  // Выгрузка без диалога сохранения: одинаково работает и в десктопе, и в
  // браузерном режиме, и не требует нового канала с доступом к файлам.
  const выгрузить = async () => {
    setОшибка('');
    try {
      const текст = await journalText();
      if (!текст.trim()) {
        setОшибка('Журнал пока пуст: он заполняется при генерации актов.');
        return;
      }
      const ссылка = document.createElement('a');
      ссылка.href = URL.createObjectURL(new Blob([текст], { type: 'text/plain;charset=utf-8' }));
      ссылка.download = 'журнал-правок.txt';
      ссылка.click();
      URL.revokeObjectURL(ссылка.href);
    } catch {
      setОшибка('Не удалось прочитать журнал.');
    }
  };

  const handleToggle = (checked: boolean) => {
    setLlm(checked);
    setLlmHintsEnabled(checked);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Настройки</DialogTitle>
      <DialogContent>
        <FormControlLabel
          control={
            <Switch
              checked={llmEnabled}
              onChange={(e) => handleToggle(e.target.checked)}
              inputProps={{ 'aria-label': 'Проверка полей через LLM' }}
            />
          }
          label="Проверка полей через LLM"
        />
        <Box sx={{ ml: 6, mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            Второй независимый способ разбора. Работает в фоне и ничего не подставляет автоматически
            — только отмечает поля, где его результат разошёлся с обычным разбором.
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Нагружает процессор на 1–3 минуты после загрузки документа. На слабых компьютерах
            проверку лучше отключить.
          </Typography>
        </Box>
        <ConverterSettings open={open} />

        <Box sx={{ mt: 2 }}>
          <Button type="button" variant="outlined" size="small" onClick={выгрузить}>
            Выгрузить журнал правок
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Текстовый файл со списком полей: что дал разбор, что ушло в акт и как вы поступили с
            пометками. Содержит персональные данные, поэтому хранится только на этом компьютере и
            никуда не отправляется.
          </Typography>
          {ошибка && (
            <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
              {ошибка}
            </Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Закрыть</Button>
      </DialogActions>
    </Dialog>
  );
};

export default SettingsDialog;
