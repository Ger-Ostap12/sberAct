// Секция «Представитель истца» (режим «Ипотека»): ФИО + срок доверенности (с/по).
// Плоские поля editedFields (representativeName / representativePoaFrom / …PoaTo).
import { FieldInput } from '../components/FieldInput';
import React from 'react';
import { Box, Typography, Grid } from '@mui/material';
import { toInputDate, fromInputDate } from '../../../shared/lib/dates';
import { isValidFio } from '../../../shared/lib/validators';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';
import LlmFieldHint, { LlmHintPending } from '../../../shared/components/LlmFieldHint';

interface RepresentativeSectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}

const RepresentativeSection: React.FC<RepresentativeSectionProps> = ({
  editedFields,
  onFieldChange,
}) => (
  <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
    <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
      Представитель истца
    </Typography>
    <Grid container spacing={2}>
      <Grid item xs={12}>
        <Box sx={LABEL_OVERLAP_BOX}>
          <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
            ФИО:
            <LlmHintPending field="representativeName" block="representative" />
          </Typography>
          <FieldInput
            fullWidth
            value={editedFields.representativeName || ''}
            onChange={(значение) => onFieldChange('representativeName', значение)}
            size="small"
            margin="dense"
            error={!isValidFio(editedFields.representativeName)}
            helperText={
              !isValidFio(editedFields.representativeName)
                ? 'ФИО: Фамилия Имя Отчество или Фамилия И.О.'
                : undefined
            }
          />
        </Box>
        <LlmFieldHint field="representativeName" block="representative" />
      </Grid>
      <Grid item xs={6}>
        <Box sx={LABEL_OVERLAP_BOX}>
          <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
            Доверенность с:
          </Typography>
          <FieldInput
            fullWidth
            type="date"
            value={toInputDate(editedFields.representativePoaFrom)}
            onChange={(значение) => onFieldChange('representativePoaFrom', fromInputDate(значение))}
            size="small"
            margin="dense"
            InputLabelProps={{ shrink: true }}
          />
        </Box>
      </Grid>
      <Grid item xs={6}>
        <Box sx={LABEL_OVERLAP_BOX}>
          <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
            Доверенность по:
          </Typography>
          <FieldInput
            fullWidth
            type="date"
            value={toInputDate(editedFields.representativePoaTo)}
            onChange={(значение) => onFieldChange('representativePoaTo', fromInputDate(значение))}
            size="small"
            margin="dense"
            InputLabelProps={{ shrink: true }}
          />
        </Box>
      </Grid>
    </Grid>
  </Box>
);

export default RepresentativeSection;
