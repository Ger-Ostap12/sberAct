// Переход к генерации. Отказы показаны рядом с кнопкой: иначе юрист видит
// только то, что нажатие ничего не сделало.
import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircle';

interface Props {
  substitutionError: string;
  /** Незаполненный обязательный выбор по ипотеке. */
  mortgageChoiceError: string | null;
  disabled: boolean;
  onContinue: () => void;
}

export const ContinueBar: React.FC<Props> = ({
  substitutionError,
  mortgageChoiceError,
  disabled,
  onContinue,
}) => (
  <Box sx={{ textAlign: 'center', mt: 4 }}>
    {substitutionError && (
      <Typography role="status" color="error" sx={{ mb: 1 }}>
        {substitutionError}
      </Typography>
    )}
    {mortgageChoiceError && (
      <Typography role="status" color="error" sx={{ mb: 1 }}>
        {mortgageChoiceError}
      </Typography>
    )}
    <Button
      variant="contained"
      size="large"
      onClick={onContinue}
      startIcon={<CheckIcon />}
      sx={{ px: 4 }}
      disabled={disabled}
    >
      Продолжить
    </Button>
  </Box>
);
