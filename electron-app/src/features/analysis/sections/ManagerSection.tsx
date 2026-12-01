import { FieldInput } from '../components/FieldInput';
import React from 'react';
import { Box, Typography, Grid } from '@mui/material';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

interface ManagerSectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
  /** Показывать поле «Саморегулируемая организация» — только для инициирующих актов
   *  (реализация/конкурсное/реструктуризация/наблюдение), где СРО обязательна. */
  showSro?: boolean;
  /** Показывать поле «ФИО» управляющего. Скрывается при банк-инициировании и у
   *  самобанкрота, где конкретный управляющий ещё не утверждён (называется только СРО). */
  showFio?: boolean;
}

/** Секция «Арбитражный управляющий» (ФИО, адрес, при инициировании — СРО). */
const ManagerSection: React.FC<ManagerSectionProps> = ({
  editedFields,
  onFieldChange,
  showSro,
  showFio = true,
}) => (
  <Box sx={{ ...BLOCK_BOX_SX, mt: 3 }}>
    <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
      Арбитражный управляющий
    </Typography>
    <Grid container spacing={2}>
      {showFio && (
        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              ФИО:
            </Typography>
            <FieldInput
              fullWidth
              value={editedFields.managerName || ''}
              onChange={(значение) => onFieldChange('managerName', значение)}
              size="small"
              margin="dense"
            />
          </Box>
        </Grid>
      )}
      <Grid item xs={12}>
        <Box sx={LABEL_OVERLAP_BOX}>
          <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
            Адрес:
          </Typography>
          <FieldInput
            fullWidth
            value={editedFields.managerAddress || ''}
            multiline
            onChange={(значение) => onFieldChange('managerAddress', значение)}
            size="small"
            margin="dense"
          />
        </Box>
      </Grid>
      {showSro && (
        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Саморегулируемая организация:
            </Typography>
            <FieldInput
              fullWidth
              value={editedFields.sroName || ''}
              multiline
              onChange={(значение) => onFieldChange('sroName', значение)}
              size="small"
              margin="dense"
            />
          </Box>
        </Grid>
      )}
    </Grid>
  </Box>
);

export default ManagerSection;
