import React from 'react';
import { Box, Tooltip } from '@mui/material';

/** Разбивка полей финансов на слагаемые (из нескольких обязательств): ключ поля →
 *  список форматированных сумм. Приходит из разбора (`financeBreakdown`). */
export type FinanceBreakdown = Record<string, string[]> | null | undefined;

/**
 * Оборачивает поле в тултип «откуда число»: слагаемые из документа и итог «= a + b»,
 * при одном слагаемом — «Из документа: N» (сумма взята как есть). Без разбивки отдаёт
 * ребёнка как есть. Тултип — при наведении.
 */
const BreakdownTip: React.FC<{
  addends?: string[] | undefined;
  total?: string | undefined;
  children: React.ReactElement;
}> = ({ addends, total, children }) => {
  if (!addends || addends.length < 1) return children;
  return (
    <Tooltip
      arrow
      placement="top"
      title={
        <Box
          sx={{ fontSize: '0.8rem', lineHeight: 1.6, py: 0.5, fontVariantNumeric: 'tabular-nums' }}
        >
          {addends.length === 1 ? (
            // Одно слагаемое: сумма взята из документа как есть — без «= итог».
            <div>Из документа: {addends[0]}</div>
          ) : (
            <>
              {addends.map((a, i) => (
                <div key={i}>
                  {i === 0 ? '  ' : '+ '}
                  {a}
                </div>
              ))}
              <Box
                sx={{
                  borderTop: '1px solid rgba(255,255,255,0.45)',
                  mt: 0.5,
                  pt: 0.5,
                  fontWeight: 600,
                }}
              >
                = {total || ''}
              </Box>
            </>
          )}
        </Box>
      }
    >
      {children}
    </Tooltip>
  );
};

export default BreakdownTip;
