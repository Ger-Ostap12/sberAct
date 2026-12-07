// Сверка финблока и итоговая сумма ипотеки. Числа считаются общим разбором
// сумм: три копии «num/fmt» в одном файле расходились при любой правке.
import React from 'react';
import { Box, Grid, TextField, Typography } from '@mui/material';
import { LABEL_OVERLAP_BOX, LABEL_OVERLAP_SX } from '@shared/styles';
import { formatAmount, parseAmount } from '../lib/amounts';

interface ReconcileProps {
  /** Слагаемые финблока: основной долг, проценты, неустойка и банкротные поля. */
  addends: Array<string | undefined>;
  total: string | undefined;
}

/** Общая сумма должна равняться сумме компонентов. Расхождение — это либо
 *  ошибка разбора, либо документ так и написан: решает юрист. */
export const FinanceReconcile: React.FC<ReconcileProps> = ({ addends, total }) => {
  const сумма = addends.reduce((acc, v) => acc + parseAmount(v), 0);
  const объявлено = parseAmount(total);
  const разница = Math.round((объявлено - сумма) * 100) / 100;
  const сходится = Math.abs(разница) < 0.01;
  return (
    <Grid item xs={12}>
      <Typography
        variant="body2"
        sx={{ mt: 1, fontWeight: 500, color: сходится ? 'success.main' : 'error.main' }}
      >
        {сходится
          ? '✓ Расчеты корректны'
          : `⚠ Не сходится: Σ компонентов = ${formatAmount(сумма)}, Общая сумма = ${formatAmount(объявлено)} (расхождение ${formatAmount(разница)}). Проверьте числа или документ.`}
      </Typography>
    </Grid>
  );
};

/** Итоговая сумма ипотеки = общая сумма долга + госпошлина. Поле только для
 *  чтения: его считает форма, а не юрист. */
export const FinanceMortgageTotal: React.FC<{
  totalDebt?: string | undefined;
  stateDuty?: string | undefined;
}> = ({ totalDebt, stateDuty }) => (
  <Grid item xs={12} sm={6}>
    <Box sx={LABEL_OVERLAP_BOX}>
      <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
        Итоговая сумма:
      </Typography>
      <TextField
        fullWidth
        value={formatAmount(parseAmount(totalDebt) + parseAmount(stateDuty))}
        size="small"
        margin="dense"
        InputProps={{ readOnly: true }}
        aria-label="Итоговая сумма"
      />
    </Box>
  </Grid>
);
