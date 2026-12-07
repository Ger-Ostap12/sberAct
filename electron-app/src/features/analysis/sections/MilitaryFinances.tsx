// Вторая часть военной ипотеки: взыскание в пользу ФГКУ «Росвоенипотека» (ЦЖЗ).
// Поля вводит юрист, расчёт по формулам показывается справочно.
import React from 'react';
import { Box, Grid, TextField, Typography } from '@mui/material';
import { AmountField } from '@shared/components';
import { fromInputDate, toInputDate } from '@shared/lib';
import { BLOCK_BOX_SX, LABEL_OVERLAP_BOX, LABEL_OVERLAP_SX } from '@shared/styles';
import { FieldInput } from '../components/FieldInput';
import { DAYS_IN_YEAR, formatAmount, overdueDays, parseAmount, rawAmount } from '../lib/amounts';

/** Число из строки суммы/ставки (пробелы/запятая/знак). */
const milNum = (v?: string): number =>
  parseFloat((v ?? '').toString().replace(/\s/g, '').replace(',', '.')) || 0;
const milFmt = (n: number): string =>
  n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Дни просрочки = разница дат периода (по − с), в днях. 0, если даты пусты/некорректны. */
const milOverdueDays = (fromStr?: string, toStr?: string): number => {
  const fromIso = toInputDate(fromStr);
  const toIso = toInputDate(toStr);
  if (!fromIso || !toIso) return 0;
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  return Math.round((to - from) / 86400000);
};

/**
 * Справочная строка формульного расчёта (ориентировочно). НЕ сверка и НЕ ошибка:
 * приоритет — введённые из документа суммы. Формула — грубая прикидка (проценты по
 * дням/365; пени — 0,1%/день от всего долга), реальная база пени — просроченные
 * платежи по графику, которого у нас нет. Поэтому показываем расчёт нейтрально
 * (серым), без ⚠, чтобы не пугать ложным расхождением на верных данных.
 */
const MilReconcile: React.FC<{ computed: number; extra?: string }> = ({ computed, extra }) => {
  const tail = extra ? ` ${extra}` : '';
  return (
    <Grid item xs={12}>
      <Typography variant="body2" sx={{ mt: 0.25, color: 'text.secondary' }}>
        Расчёт по формуле (ориентировочно): {formatAmount(computed)}.{tail}
      </Typography>
    </Grid>
  );
};

/** Ячейка суммы (полуширина) с overlap-меткой — для блока ЦЖЗ (военная ипотека).
 *  Ипотека → красивый формат по blur (AmountField). */
const MilAmountField: React.FC<{
  label: string;
  field: string;
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}> = ({ label, field, editedFields, onFieldChange }) => (
  <Grid item xs={12} sm={6}>
    <Box sx={LABEL_OVERLAP_BOX}>
      <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
        {label}
      </Typography>
      <AmountField
        fullWidth
        value={editedFields[field] || ''}
        onValueChange={(v) => onFieldChange(field, v)}
        size="small"
        margin="dense"
        placeholder="0,00"
      />
    </Box>
  </Grid>
);

/**
 * Часть 2 военной ипотеки: «Взыскание в пользу ФГКУ «Росвоенипотека» (ЦЖЗ)».
 * Поля вводит пользователь (отдельные mil*-ключи, не пересекаются с «кредитной»
 * частью). ПРИОРИТЕТ — введённые значения; расчёт по формулам показывается как
 * СВЕРКА (✓/⚠). Формулы:
 *   дни просрочки = «Период по» − «с»;
 *   Проценты = Осн. долг ЦЖЗ × (Процентная ставка/100) × (дни / 365);
 *   Пени     = Осн. долг ЦЖЗ × (Ставка пени/100) × дни;
 *   Общая сумма взыскания = Осн. долг ЦЖЗ + Проценты + Пени.
 */
const CzzMilitaryFinances: React.FC<{
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}> = ({ editedFields, onFieldChange }) => {
  const principal = parseAmount(editedFields.milPrincipalCzz);
  const days = overdueDays(editedFields.milInterestPeriodFrom, editedFields.milInterestPeriodTo);
  const interestCalc =
    principal * (parseAmount(editedFields.milInterestRate) / 100) * (days / DAYS_IN_YEAR);
  const penaltyCalc = principal * (parseAmount(editedFields.milPenaltyRate) / 100) * days;

  // Итог сверяем со значениями, введёнными пользователем (не с формулой).
  const claim = parseAmount(editedFields.milTotalClaim);
  const totalFromInput =
    principal + parseAmount(editedFields.milLoanInterest) + parseAmount(editedFields.milPenaltySum);
  const totalDiff = Math.round((claim - totalFromInput) * 100) / 100;
  const totalOk = Math.abs(totalDiff) < 0.01;

  return (
    <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
      <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
        Взыскание в пользу ФГКУ «Росвоенипотека» (ЦЖЗ)
      </Typography>
      <Grid container spacing={2}>
        {[
          ['cjzClaimant1381', 'Взыскатель по ЦЖЗ', false],
          ['milCzzContractNumber', 'Номер договора ЦЖЗ', false],
          ['milCzzContractDate', 'Дата договора ЦЖЗ', true],
          ['milFutureInterestFrom', 'Дата начала будущих процентов', true],
        ].map(([field, label, isDate]) => (
          <Grid item xs={12} sm={6} key={String(field)}>
            <FieldInput
              fullWidth
              size="small"
              label={String(label)}
              type={isDate ? 'date' : 'text'}
              value={
                isDate
                  ? toInputDate(editedFields[String(field)])
                  : editedFields[String(field)] || ''
              }
              onChange={(value) =>
                onFieldChange(String(field), isDate ? fromInputDate(value) : value)
              }
              {...(isDate ? { InputLabelProps: { shrink: true } } : {})}
            />
          </Grid>
        ))}
        <MilAmountField
          label="Госпошлина в доход местного бюджета:"
          field="stateDutyLocalBudget1363"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <MilAmountField
          label="Основной долг по ЦЖЗ:"
          field="milPrincipalCzz"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <MilAmountField
          label="Процентная ставка (%):"
          field="milInterestRate"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <MilAmountField
          label="Ставка пени (%):"
          field="milPenaltyRate"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <Grid item xs={12} sm={6} />
        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Период начисления процентов с:
            </Typography>
            <FieldInput
              fullWidth
              type="date"
              value={toInputDate(editedFields.milInterestPeriodFrom)}
              onChange={(значение) =>
                onFieldChange('milInterestPeriodFrom', fromInputDate(значение))
              }
              size="small"
              margin="dense"
              InputLabelProps={{ shrink: true }}
            />
          </Box>
        </Grid>
        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Период начисления процентов по:
            </Typography>
            <FieldInput
              fullWidth
              type="date"
              value={toInputDate(editedFields.milInterestPeriodTo)}
              onChange={(значение) => onFieldChange('milInterestPeriodTo', fromInputDate(значение))}
              size="small"
              margin="dense"
              InputLabelProps={{ shrink: true }}
            />
          </Box>
        </Grid>

        {/* Проценты за пользование займом (ввод) + справочный расчёт. */}
        <MilAmountField
          label="Проценты за пользование займом:"
          field="milLoanInterest"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <MilReconcile computed={interestCalc} extra={`Дней просрочки: ${days}.`} />

        {/* Пени (ввод) + справочный расчёт. */}
        <MilAmountField
          label="Пени:"
          field="milPenaltySum"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <MilReconcile computed={penaltyCalc} extra={`Дней просрочки: ${days}.`} />

        {/* Общая сумма взыскания (ввод) + проверка = Осн. долг ЦЖЗ + Проценты + Пени. */}
        <MilAmountField
          label="Общая сумма взыскания:"
          field="milTotalClaim"
          editedFields={editedFields}
          onFieldChange={onFieldChange}
        />
        <Grid item xs={12}>
          <Typography
            variant="body2"
            sx={{ mt: 0.25, fontWeight: 500, color: totalOk ? 'success.main' : 'warning.main' }}
          >
            {totalOk
              ? '✓ Общая сумма взыскания сходится (Осн. долг ЦЖЗ + Проценты + Пени)'
              : `⚠ Общая сумма взыскания = ${formatAmount(claim)}, а Осн. долг ЦЖЗ + Проценты + Пени = ${formatAmount(totalFromInput)} (расхождение ${formatAmount(totalDiff)}).`}
          </Typography>
        </Grid>
      </Grid>
    </Box>
  );
};

export default CzzMilitaryFinances;
