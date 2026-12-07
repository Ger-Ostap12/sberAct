// Место секции в сетке формы: граница ошибок плюс одинаковая раскладка.
// Отдельный компонент, потому что иначе эти семь строк повторяются 25 раз.
import React from 'react';
import { Grid } from '@mui/material';
import { SectionBoundary } from '@shared/components';

interface Props {
  /** Имя секции: его же показывает граница ошибок, если секция упала. */
  name: string;
  /** Ширина на средних экранах. Без неё секция занимает строку целиком. */
  md?: number | undefined;
}

export const SectionSlot: React.FC<React.PropsWithChildren<Props>> = ({ name, md, children }) => (
  <Grid item xs={12} {...(md === undefined ? {} : { md })} sx={{ display: 'flex', minWidth: 0 }}>
    <SectionBoundary name={name}>{children}</SectionBoundary>
  </Grid>
);
