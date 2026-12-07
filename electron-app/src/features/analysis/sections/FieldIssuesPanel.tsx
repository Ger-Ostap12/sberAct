import React from 'react';
import { Alert, AlertTitle, Box, Chip, Typography } from '@mui/material';
import { FieldIssue } from '@entities/llm-check';
import { fieldLabel } from '@shared/lib';

/**
 * Панель «поля, требующие внимания» — то, что контракт поля (backend
 * `field_contract`) счёл чужим или подозрительным.
 *
 * Зачем. Разбор может уверенно положить в поле мусор: «Арбитражный суд Ростовской
 * области» приезжал в «Ссудную задолженность» и печатался в акте как «основной долг
 * в размере Арбитражный суд Ростовской области руб.», а документ при этом получал
 * общую уверенность 0.95. Документный `confidence` такие случаи не различает
 * (три значения на весь корпус), поэтому юристу нужен адресный список: вот эти
 * поля посмотри первыми.
 */

/** Одна претензия, но ко всем полям, где лежит то же значение по той же причине. */
interface GroupedIssue {
  fields: string[];
  reason: string;
  value: string;
  cleared: boolean;
}

/**
 * Схлопывает претензии с одинаковой причиной И одинаковым значением.
 *
 * Зачем. Один и тот же ИНН разбор кладёт сразу в несколько полей (`inn`,
 * `companyInn`, `debtors[0].inn`), и панель показывала ОДНУ проблему как ТРИ —
 * ровно там, где обязана снижать шум. Значение входит в ключ: два РАЗНЫХ битых
 * ИНН в разных полях — это две настоящие проблемы, схлопывать их нельзя.
 */
const groupIssues = (issues: FieldIssue[]): GroupedIssue[] => {
  const groups = new Map<string, GroupedIssue>();
  issues.forEach((issue) => {
    const value = issue.value || '';
    const key = `${issue.cleared}|${issue.reason}|${value}`;
    const existing = groups.get(key);
    if (existing) {
      existing.fields.push(issue.field);
      return;
    }
    groups.set(key, {
      fields: [issue.field],
      reason: issue.reason,
      value,
      cleared: !!issue.cleared,
    });
  });
  return Array.from(groups.values());
};

interface FieldIssuesPanelProps {
  issues?: FieldIssue[];
}

const FieldIssuesPanel: React.FC<FieldIssuesPanelProps> = ({ issues }) => {
  if (!issues || issues.length === 0) return null;

  // Вычищенные — сверху: там поле пустое, его надо заполнить, это блокирует акт.
  // Помеченные — ниже: значение на месте, но его стоит сверить с документом.
  const grouped = groupIssues(issues);
  const cleared = grouped.filter((i) => i.cleared);
  const flagged = grouped.filter((i) => !i.cleared);

  const renderIssue = (issue: GroupedIssue, idx: number) => (
    <Box key={`${issue.fields[0]}-${idx}`} sx={{ mb: 0.75 }}>
      <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>
        {issue.fields.map(fieldLabel).join(', ')}
      </Typography>
      <Typography variant="body2" component="span" sx={{ ml: 0.5 }}>
        — {issue.reason}
      </Typography>
      {issue.value && (
        <Chip
          size="small"
          variant="outlined"
          // «было» только для очищенных: у помеченных значение осталось в поле,
          // и подпись «было» заставляла думать, что его стёрли.
          label={`${issue.cleared ? 'было' : 'значение'}: ${
            issue.value.length > 60 ? `${issue.value.slice(0, 60)}…` : issue.value
          }`}
          sx={{ ml: 1, maxWidth: '100%' }}
        />
      )}
    </Box>
  );

  return (
    <Alert severity="warning" sx={{ mb: 2 }}>
      <AlertTitle>Поля, требующие внимания</AlertTitle>
      {cleared.length > 0 && (
        <Box sx={{ mb: flagged.length ? 1 : 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            Очищены — значение принадлежало другому полю, введите верное:
          </Typography>
          {cleared.map(renderIssue)}
        </Box>
      )}
      {flagged.length > 0 && (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            Оставлены, но проверьте по документу:
          </Typography>
          {flagged.map(renderIssue)}
        </Box>
      )}
    </Alert>
  );
};

export default FieldIssuesPanel;
