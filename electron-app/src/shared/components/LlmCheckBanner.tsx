import React, { useEffect, useRef } from 'react';
import { Box, Button, Collapse, Stack, Tooltip, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import { useLlmChecksContext } from '../../features/analysis/lib/LlmChecksContext';

/**
 * Расхождение проверки: выбор из двух с цитатами документа.
 *
 * Почему не галочка «Заменить?»: для ФИО и адресов оба значения есть в
 * документе, и спор идёт не о том, какое написано, а о том, кому оно
 * принадлежит. Решает это ЦИТАТА, а не кнопка. Заранее отмеченная галочка была
 * бы тем же автозаполнением через чёрный ход, поэтому ничего не предотмечено, а
 * подстановку делает юрист.
 *
 * Enter подстановку НЕ делает: случайное нажатие не должно менять ФИО.
 */

interface Props {
  /** Ключ поля формы: `debtors[0].name`, `principalDebt`, … */
  field: string;
}

const ЦИТАТА = {
  display: 'block',
  fontStyle: 'italic',
  color: 'text.secondary',
  mt: 0.25,
  lineHeight: 1.35,
} as const;

// Кнопки-ссылки: баннер стоит в колонке шириной в поле, и обычные кнопки MUI
// занимали бы больше места, чем сама подсказка.
const КНОПКА = {
  minWidth: 0,
  p: 0,
  fontSize: 12,
  textTransform: 'none',
  lineHeight: 1.4,
} as const;

const LlmCheckBanner: React.FC<Props> = ({ field }) => {
  const { resultFor, apply, dismiss, noteShown } = useLlmChecksContext();
  const result = resultFor(field);
  const показано = useRef(false);
  const [развёрнуто, setРазвёрнуто] = React.useState(false);
  const расхождение = !!result && result.verdict === 'different' && !!result.value;

  useEffect(() => {
    // Отношение польза/шум считается от ПОКАЗАННЫХ пометок, поэтому показ —
    // такое же событие журнала, как правка. Один раз на поле.
    if (расхождение && !показано.current) {
      показано.current = true;
      noteShown(field, result?.parsed, result?.value || '');
    }
  }, [расхождение, field, noteShown, result]);

  // Совпало — тихая отметка: это не «ошибки нет», а «значение сверено вторым,
  // независимым способом». Молчать тут неправильно: юрист не отличит
  // проверенное поле от непроверенного.
  if (result && result.verdict === 'confirmed') {
    return (
      <Tooltip title="Значение подтверждено независимой проверкой по тексту документа">
        <Box
          sx={{ mt: 0.25, display: 'flex', alignItems: 'center', gap: 0.5, opacity: 0.6 }}
          data-testid="llm-check-confirmed"
        >
          <CheckIcon sx={{ fontSize: 14 }} />
          <Typography variant="caption" color="text.secondary">
            сверено независимой проверкой
          </Typography>
        </Box>
      </Tooltip>
    );
  }

  if (!расхождение || !result) return null;

  const цитаты = result.quotes;
  const арифметика = result.arithmetic;
  const довод = арифметика?.parsed !== арифметика?.model ? арифметика : null;

  return (
    <Box
      data-testid="llm-check-banner"
      sx={{
        mt: 0.5,
        pl: 1,
        borderLeft: 2,
        borderColor: 'warning.main',
        color: 'text.secondary',
      }}
    >
      <Typography variant="caption" component="div" sx={{ lineHeight: 1.4 }}>
        Проверка нашла другое: <b>{result.value}</b>
      </Typography>
      {довод && (
        <Typography variant="caption" component="div" sx={{ lineHeight: 1.4 }}>
          {довод.parsed
            ? 'с вашим значением сумма сходится с итогом'
            : 'с этим значением сумма сходится с итогом'}
        </Typography>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 0.25, flexWrap: 'wrap' }}>
        <Button
          type="button"
          size="small"
          sx={КНОПКА}
          onClick={() => apply(field, result.value as string)}
        >
          Подставить
        </Button>
        <Button
          type="button"
          size="small"
          sx={КНОПКА}
          color="inherit"
          onClick={() => dismiss(field)}
        >
          Оставить своё
        </Button>
        <Button
          type="button"
          size="small"
          sx={КНОПКА}
          color="inherit"
          aria-expanded={развёрнуто}
          onClick={() => setРазвёрнуто((v) => !v)}
        >
          {развёрнуто ? 'Скрыть цитаты' : 'Цитаты'}
        </Button>
      </Stack>

      {/* Цитаты спрятаны по умолчанию: в колонке шириной в поле они занимают
          пол-экрана, а нужны только когда юрист решает спор. */}
      <Collapse in={развёрнуто} unmountOnExit>
        <Box sx={{ pb: 0.5 }}>
          <Typography variant="caption" component="div" sx={ЦИТАТА}>
            ваше значение {result.parsed}
            {цитаты?.parsed ? `: «${цитаты.parsed}»` : ''}
          </Typography>
          <Typography variant="caption" component="div" sx={ЦИТАТА}>
            проверка {result.value}
            {цитаты?.model ? `: «${цитаты.model}»` : ''}
          </Typography>
        </Box>
      </Collapse>
    </Box>
  );
};

export default LlmCheckBanner;
