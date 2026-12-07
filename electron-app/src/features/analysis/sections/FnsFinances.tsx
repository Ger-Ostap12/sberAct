// ФНС-раскладка «Финансовых данных»: задолженность уполномоченного органа
// структурирована по очередям реестра, плоский общий блок для неё не подходит.
import React from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Grid,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { BLOCK_BOX_SX } from '@shared/styles';
import { FieldInput } from '../components/FieldInput';
import { formatAmount, parseAmount, rawAmount } from '../lib/amounts';

interface Props {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}

// --- ФНС-раскладка: подблок очереди — 9 строк (порядок = бэкенд FNS_QUEUE_FIELD_ORDER).
//     Ключ поля = `fnsQ{n}{suffix}`. «налог/осн.долг» → LoanDebt, «недоимка» → Arrears
//     (см. память fns-queue-finances). Знак «-» (отриц. взносы) приходит в значении.
const FNS_QUEUE_FIELDS: { suffix: string; label: string }[] = [
  { suffix: 'Total', label: 'Общая сумма долга в очереди:' },
  { suffix: 'Arrears', label: 'Недоимка:' },
  { suffix: 'Penalties', label: 'Штрафные санкции:' },
  { suffix: 'Forfeit', label: 'Неустойка/пени:' },
  { suffix: 'Ndfl', label: 'НДФЛ:' },
  { suffix: 'Insurance', label: 'Страховые взносы:' },
  { suffix: 'LoanDebt', label: 'Ссудная задолженность (просроченный основной долг):' },
  { suffix: 'LoanDuty', label: 'Ссудная ГП:' },
  { suffix: 'Commission', label: 'Комиссия банка:' },
];
const FNS_QUEUE_TITLES = ['Первая очередь', 'Вторая очередь', 'Третья очередь'];
// Суффиксы полей-компонентов очереди (всё, кроме подытога Total) — для сверки.
const FNS_COMPONENT_SUFFIXES = FNS_QUEUE_FIELDS.filter((f) => f.suffix !== 'Total').map(
  (f) => f.suffix,
);

/**
 * Строка сверки: указанный подытог (`expected`) против суммы слагаемых (`sum`).
 * Пустой блок (обе величины по нулям) не показываем — чтобы не пугать «✓» там,
 * где ничего не заполнено. Логика ⚠/✓ — как в общем (не-ФНС) блоке.
 */
const FnsReconcile: React.FC<{ label: string; expected: number; sum: number }> = ({
  label,
  expected,
  sum,
}) => {
  if (expected === 0 && sum === 0) return null;
  const diff = Math.round((expected - sum) * 100) / 100;
  const ok = Math.abs(diff) < 0.01;
  return (
    <Grid item xs={12}>
      <Typography
        variant="body2"
        sx={{ mt: 0.5, fontWeight: 500, color: ok ? 'success.main' : 'error.main' }}
      >
        {ok
          ? `✓ ${label}: сходится`
          : `⚠ ${label}: Σ строк = ${formatAmount(sum)}, указано ${formatAmount(expected)} (расхождение ${formatAmount(diff)}). Проверьте числа или документ.`}
      </Typography>
    </Grid>
  );
};

// Метка ФНС-ячеек — в ОБЫЧНОМ потоке над полем (не overlap): часть подписей длинные
// («Ссудная задолженность (просроченный основной долг)») и при абсолютном наложении
// переносятся на 2–3 строки и наезжают на инпут. Обычная метка переносится чисто.
const FNS_FIELD_LABEL_SX = {
  display: 'block',
  mb: 0.5,
  fontSize: '0.875rem',
  color: 'text.secondary',
  lineHeight: 1.2,
} as const;

/** Ячейка суммы (полуширина) — переиспользуется в ФНС-раскладке. */
const FnsAmountField: React.FC<{
  label: string;
  field: string;
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}> = ({ label, field, editedFields, onFieldChange }) => (
  <Grid item xs={12} sm={6}>
    <Typography variant="body2" sx={FNS_FIELD_LABEL_SX}>
      {label}
    </Typography>
    <FieldInput
      fullWidth
      value={editedFields[field] || ''}
      onChange={(значение) => onFieldChange(field, rawAmount(значение))}
      size="small"
      margin="none"
      placeholder="0.00"
    />
  </Grid>
);

/**
 * ФНС-раскладка «Финансовых данных»: 4 подблока (Общая информация + 1/2/3 очередь).
 * Задолженность уполномоченного органа структурирована по очередям реестра требований
 * кредиторов, поэтому плоский общий блок для ФНС не подходит. Банкротной ГП у ФНС нет.
 * Подблоки — Accordion (развёрнуты по умолчанию). См. память fns-queue-finances.
 */
const FnsFinances: React.FC<Props> = ({ editedFields, onFieldChange }) => (
  <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
    <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
      Финансовые данные
    </Typography>

    <Accordion defaultExpanded disableGutters sx={{ mb: 1 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-label="Общая информация">
        <Typography variant="subtitle1" sx={{ fontWeight: 'bold', color: 'primary.main' }}>
          Общая информация
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Grid container spacing={2}>
          <FnsAmountField
            label="Общая сумма долга:"
            field="totalDebt"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
          {editedFields.fnsTotalComputed === '1' && (
            <Grid item xs={12}>
              <Typography variant="body2" sx={{ color: 'warning.main', fontWeight: 500 }}>
                ⚠ Общая сумма долга не указана в заявлении — вычислена как сумма подытогов трёх
                очередей. Проверьте значение.
              </Typography>
            </Grid>
          )}
          {/* Даты ПП депозит/ГП — в блоке «Платёжные поручения». */}
          {/* Сверка: Общая сумма долга = Σ подытогов трёх очередей. */}
          <FnsReconcile
            label="Общая сумма долга"
            expected={parseAmount(editedFields.totalDebt)}
            sum={[1, 2, 3].reduce((acc, n) => acc + parseAmount(editedFields[`fnsQ${n}Total`]), 0)}
          />
        </Grid>
      </AccordionDetails>
    </Accordion>

    {[1, 2, 3].map((n) => (
      <Accordion key={n} defaultExpanded disableGutters sx={{ mb: 1 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-label={FNS_QUEUE_TITLES[n - 1]}>
          <Typography variant="subtitle1" sx={{ fontWeight: 'bold', color: 'primary.main' }}>
            {FNS_QUEUE_TITLES[n - 1]}
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Grid container spacing={2}>
            {FNS_QUEUE_FIELDS.map((f) => (
              <FnsAmountField
                key={f.suffix}
                label={f.label}
                field={`fnsQ${n}${f.suffix}`}
                editedFields={editedFields}
                onFieldChange={onFieldChange}
              />
            ))}
            {/* Сверка: подытог очереди = Σ её слагаемых (недоимка+штраф+пени+НДФЛ+
                взносы+ссудная задолж.+ссудная ГП+комиссия). */}
            <FnsReconcile
              label="Итог очереди"
              expected={parseAmount(editedFields[`fnsQ${n}Total`])}
              sum={FNS_COMPONENT_SUFFIXES.reduce(
                (acc, suf) => acc + parseAmount(editedFields[`fnsQ${n}${suf}`]),
                0,
              )}
            />
          </Grid>
        </AccordionDetails>
      </Accordion>
    ))}
  </Box>
);

export default FnsFinances;
