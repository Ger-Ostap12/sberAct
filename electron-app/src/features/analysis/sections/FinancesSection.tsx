import React from 'react';
import { Box, Grid, Tooltip, Typography } from '@mui/material';
import { AmountField } from '@shared/components';
import { FieldQualityMark, type FieldQuality } from '@entities/llm-check';
import type { MortgageKind } from '@entities/collateral';
import { fromInputDate, isFnsCreditor, toInputDate } from '@shared/lib';
import { BLOCK_BOX_SX, LABEL_OVERLAP_BOX, LABEL_OVERLAP_SX } from '@shared/styles';
import { FieldInput } from '../components/FieldInput';
import LlmFieldHint from '../components/LlmFieldHint';
import BreakdownTip, { type FinanceBreakdown } from './BreakdownTip';
import { FinanceMortgageTotal, FinanceReconcile } from './FinanceChecks';
import FnsFinances from './FnsFinances';
import CzzMilitaryFinances from './MilitaryFinances';
import { rawAmount } from '../lib/amounts';

export type { FinanceBreakdown };

interface FinancesSectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
  /** Разбивка «откуда число» для тултипа поля (только не-ФНС). */
  financeBreakdown?: FinanceBreakdown | undefined;
  /** Уровень доверия по полям (`fieldQuality`): поля уровня 'low' обводятся и
   *  получают тултип с причиной. Денежные поля — главная жертва чужого текста. */
  fieldQuality?: Record<string, FieldQuality> | undefined;
  /** Режим формы. В ипотеке добавляется вычисляемая «Итоговая сумма». */
  mode?: 'bankruptcy' | 'mortgage' | undefined;
  /** Вид ипотеки. При 'military' блок финансов — поля военной ипотеки (ЦЖЗ). */
  mortgageKind?: MortgageKind | undefined;
}

/**
 * Секция «Финансовые данные»: суммы долга + сверка (Общая = осн.долг + проценты +
 * неустойка + штрафы + ссудная ГП + комиссия) + даты ПП. Перенесено из
 * DocumentAnalysis 1:1 (мёртвый no-op onBlur убран).
 *
 * Для кредитора-ФНС (авто-детект или ручной выбор «ФНС») раскладка перестраивается
 * в 4 подблока по очередям реестра (FnsFinances). Военная ипотека — ДВА блока:
 * «Задолженность по кредитному договору» (поля обычной ипотеки) + «Взыскание в
 * пользу Росвоенипотеки» (ЦЖЗ, CzzMilitaryFinances).
 */
const FinancesSection: React.FC<FinancesSectionProps> = ({
  editedFields,
  onFieldChange,
  financeBreakdown,
  fieldQuality,
  mode = 'bankruptcy',
  mortgageKind = 'civil',
}) => {
  if (isFnsCreditor(editedFields.creditorName)) {
    return <FnsFinances editedFields={editedFields} onFieldChange={onFieldChange} />;
  }
  const isMortgage = mode === 'mortgage';
  const isDdu = isMortgage && (mortgageKind === 'ddu' || mortgageKind === 'military');
  const interestValue = isDdu
    ? (editedFields.interest ?? editedFields.interest14 ?? '')
    : editedFields.interest || '';
  const penaltyValue = isDdu
    ? (editedFields.forfeit ?? editedFields.forfeit15 ?? '')
    : editedFields.forfeit || '';
  // Военная ипотека: финблок из ДВУХ частей — «Задолженность по кредитному
  // договору» (поля обычной ипотеки, из заявления) + «Взыскание в пользу
  // Росвоенипотеки» (ЦЖЗ, вводит пользователь; отдельные mil*-ключи + формула).
  const isMilitary = isMortgage && mortgageKind === 'military';
  const brk = financeBreakdown || undefined;
  const q = (field: string) => fieldQuality?.[field];
  // Часть полей формы показывает одно из двух backend-полей («Ссудная
  // задолженность» = principalDebt OR loanDebt): претензия к любому из них
  // относится к тому, что видит юрист.
  const qAny = (...fields: string[]) =>
    fields.map((f) => fieldQuality?.[f]).find((item) => item?.level === 'low') ||
    (fields[0] ? fieldQuality?.[fields[0]] : undefined);

  const stateDutyLabel = isMortgage ? 'Госпошлина:' : 'Банкротная госпошлина:';
  // Длинная банкротная метка в overlap-стиле наезжает на инпут; в ипотеке —
  // короткий вариант (и по ТЗ в исковой части она так и называется).
  const principalLabel = isMortgage
    ? 'Просроченный основной долг:'
    : 'Ссудная задолженность (просроченный основной долг):';

  // Денежное поле: в ипотеке — красивый формат по blur (123 456,78, ввод через
  // запятую/точку); в банкротстве — прежний ввод (rawAmount) 1-в-1 (снапшот цел).
  const money = (value: string, onSet: (v: string) => void) =>
    isMortgage ? (
      <AmountField
        fullWidth
        size="small"
        margin="dense"
        placeholder="0,00"
        value={value}
        onValueChange={onSet}
      />
    ) : (
      <FieldInput
        fullWidth
        value={value}
        onChange={(значение) => onSet(rawAmount(значение))}
        size="small"
        margin="dense"
        placeholder="0.00"
      />
    );
  // В военной ипотеке первая часть озаглавлена по своему предмету.
  const blockTitle = isMilitary ? 'Задолженность по кредитному договору' : 'Финансовые данные';

  const civilBlock = (
    <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
      <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
        {blockTitle}
      </Typography>
      <Grid container spacing={2}>
        {/* Военная ипотека: реквизиты кредитного договора и период задолженности
          (из заявления) — «…по кредитному договору № от … за период с … по …». */}
        {isMilitary && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Номер кредитного договора:
              </Typography>
              <FieldInput
                fullWidth
                value={editedFields.creditContractNumber || ''}
                onChange={(значение) => onFieldChange('creditContractNumber', значение)}
                size="small"
                margin="dense"
              />
            </Box>
          </Grid>
        )}
        {isMilitary && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Дата кредитного договора:
              </Typography>
              <FieldInput
                fullWidth
                type="date"
                value={toInputDate(editedFields.creditContractDate)}
                onChange={(значение) =>
                  onFieldChange('creditContractDate', fromInputDate(значение))
                }
                size="small"
                margin="dense"
                InputLabelProps={{ shrink: true }}
              />
            </Box>
          </Grid>
        )}
        {isMilitary && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Период задолженности с:
              </Typography>
              <FieldInput
                fullWidth
                type="date"
                value={toInputDate(editedFields.creditPeriodFrom)}
                onChange={(значение) => onFieldChange('creditPeriodFrom', fromInputDate(значение))}
                size="small"
                margin="dense"
                InputLabelProps={{ shrink: true }}
              />
            </Box>
          </Grid>
        )}
        {isMilitary && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Период задолженности по:
              </Typography>
              <FieldInput
                fullWidth
                type="date"
                value={toInputDate(editedFields.creditPeriodTo)}
                onChange={(значение) => onFieldChange('creditPeriodTo', fromInputDate(значение))}
                size="small"
                margin="dense"
                InputLabelProps={{ shrink: true }}
              />
            </Box>
          </Grid>
        )}
        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Общая сумма долга:
            </Typography>
            <FieldQualityMark quality={q('totalDebt')}>
              {money(editedFields.totalDebt || '', (v) => onFieldChange('totalDebt', v))}
            </FieldQualityMark>
            <LlmFieldHint field="totalDebt" block="finances" />
          </Box>
        </Grid>

        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Проценты:
            </Typography>
            <BreakdownTip addends={brk?.interest} total={editedFields.interest}>
              <FieldQualityMark quality={q('interest')}>
                {money(interestValue, (v) => onFieldChange('interest', v))}
              </FieldQualityMark>
            </BreakdownTip>
            <LlmFieldHint field="interest" block="finances" />
          </Box>
        </Grid>

        {/* Штрафные санкции — в ипотеке не нужны. */}
        {!isMortgage && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Штрафные санкции:
              </Typography>
              <BreakdownTip addends={brk?.penalties} total={editedFields.penalties}>
                <FieldInput
                  fullWidth
                  value={editedFields.penalties || ''}
                  onChange={(значение) => onFieldChange('penalties', rawAmount(значение))}
                  size="small"
                  margin="dense"
                  placeholder="0.00"
                />
              </BreakdownTip>
            </Box>
          </Grid>
        )}

        <Grid item xs={12} sm={isDdu ? 12 : 6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              {isDdu ? 'Неустойка за просроченный основной долг:' : 'Неустойка:'}
            </Typography>
            <BreakdownTip addends={brk?.forfeit} total={editedFields.forfeit}>
              <FieldQualityMark quality={q('forfeit')}>
                {money(penaltyValue, (v) => onFieldChange('forfeit', v))}
              </FieldQualityMark>
            </BreakdownTip>
            <LlmFieldHint field="forfeit" block="finances" />
          </Box>
        </Grid>

        {isDdu && (
          <Grid item xs={12}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Неустойка за просроченные проценты:
              </Typography>
              <AmountField
                fullWidth
                size="small"
                margin="dense"
                placeholder="0,00"
                inputProps={{ 'aria-label': 'Неустойка за просроченные проценты' }}
                value={editedFields.forfeitInterest1362 ?? ''}
                onValueChange={(value) => onFieldChange('forfeitInterest1362', value)}
              />
            </Box>
          </Grid>
        )}

        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              {principalLabel}
            </Typography>
            <BreakdownTip
              addends={brk?.principalDebt}
              total={editedFields.principalDebt || editedFields.loanDebt}
            >
              <FieldQualityMark quality={qAny('principalDebt', 'loanDebt')}>
                {money(editedFields.principalDebt || editedFields.loanDebt || '', (value) => {
                  onFieldChange('principalDebt', value);
                  onFieldChange('loanDebt', value);
                })}
              </FieldQualityMark>
            </BreakdownTip>
            <LlmFieldHint field="principalDebt" block="finances" />
          </Box>
        </Grid>

        <Grid item xs={12} sm={6}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              {stateDutyLabel}
            </Typography>
            {money(editedFields.stateDuty16 ?? editedFields.stateDuty ?? '', (value) => {
              onFieldChange('stateDuty16', value);
              onFieldChange('stateDuty', value);
            })}
            <LlmFieldHint field="stateDuty" block="finances" />
          </Box>
        </Grid>

        {/* Ссудная госпошлина — банкротный реквизит, в ипотеке не нужен. */}
        {!isMortgage && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Ссудная госпошлина:
              </Typography>
              <BreakdownTip addends={brk?.loanStateDuty17} total={editedFields.loanStateDuty17}>
                <FieldInput
                  fullWidth
                  value={editedFields.loanStateDuty17 ?? ''}
                  onChange={(значение) => onFieldChange('loanStateDuty17', rawAmount(значение))}
                  size="small"
                  margin="dense"
                  placeholder="0.00"
                />
              </BreakdownTip>
            </Box>
          </Grid>
        )}

        {/* Комиссия Банка — в ипотеке не нужна. */}
        {!isMortgage && (
          <Grid item xs={12} sm={6}>
            <Box sx={LABEL_OVERLAP_BOX}>
              <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                Комиссия Банка:
              </Typography>
              <FieldInput
                fullWidth
                value={editedFields.bankCommission || ''}
                onChange={(значение) => onFieldChange('bankCommission', rawAmount(значение))}
                size="small"
                margin="dense"
                placeholder="0.00"
              />
            </Box>
          </Grid>
        )}

        {/* Сверка финблока: Общая сумма = осн.долг + проценты + неустойка (+ в
          банкротстве: штрафные санкции + ссудная госпошлина + комиссия банка).
          В ипотеке эти три поля скрыты и в сверку не входят. */}
        <FinanceReconcile
          addends={[
            editedFields.principalDebt || editedFields.loanDebt,
            interestValue,
            penaltyValue,
            isDdu ? editedFields.forfeitInterest1362 : undefined,
            isMortgage ? undefined : editedFields.penalties,
            isMortgage ? undefined : editedFields.loanStateDuty17,
            isMortgage ? undefined : editedFields.bankCommission,
          ]}
          total={editedFields.totalDebt}
        />

        {/* Итоговая сумма (ипотека) = Общая сумма долга + банкротная госпошлина.
          Вычисляется автоматически, поле только для чтения. */}
        {isMortgage && (
          <FinanceMortgageTotal
            totalDebt={editedFields.totalDebt}
            stateDuty={editedFields.stateDuty16 ?? editedFields.stateDuty}
          />
        )}

        {/* Даты ПП депозит/ГП — в блоке «Платёжные поручения»: он виден и у
          самобанкрота, у которого финансы скрыты. */}
      </Grid>
    </Box>
  );

  // Военная ипотека: к «кредитной» части добавляем блок взыскания по ЦЖЗ.
  // Два блока — в адаптивном ряду (side-by-side на широком экране, стопкой на
  // узком). Без обёртки родительский display:flex сжимал бы их в четверть ширины.
  if (isMilitary) {
    return (
      <Box
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, width: '100%', alignItems: 'flex-start' }}
      >
        <Box sx={{ flex: '1 1 360px', minWidth: 0 }}>{civilBlock}</Box>
        <Box sx={{ flex: '1 1 360px', minWidth: 0 }}>
          <CzzMilitaryFinances editedFields={editedFields} onFieldChange={onFieldChange} />
        </Box>
      </Box>
    );
  }
  return civilBlock;
};

export default FinancesSection;
