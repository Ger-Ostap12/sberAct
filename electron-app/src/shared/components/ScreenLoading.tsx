// Заглушка на время загрузки экрана: тяжёлые шаги мастера приходят отдельными
// кусками сборки, и между нажатием и экраном есть пауза на их загрузку.
import React from 'react';
import { Box, CircularProgress, Typography } from '@mui/material';

const ScreenLoading: React.FC<{ title?: string | undefined }> = ({
  title = 'Загружаем экран…',
}) => (
  <Box sx={{ textAlign: 'center', py: 8 }}>
    <CircularProgress size={48} sx={{ mb: 2 }} />
    <Typography variant="body1" color="text.secondary">
      {title}
    </Typography>
  </Box>
);

export default ScreenLoading;
