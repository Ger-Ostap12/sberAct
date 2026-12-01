// Секция «Представитель ответчика» (режим «Ипотека»): только ФИО.
// Плоское поле editedFields.respondentRepresentativeName.
import { FieldInput } from '../components/FieldInput';
import React from 'react';
import { Box, Typography, Grid } from '@mui/material';
import { isValidFio } from '../../../shared/lib/validators';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

interface RespondentRepresentativeSectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}

const RespondentRepresentativeSection: React.FC<RespondentRepresentativeSectionProps> = ({
  editedFields,
  onFieldChange,
}) => (
  <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
    <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
      Представитель ответчика
    </Typography>
    <Grid container spacing={2}>
      <Grid item xs={12}>
        <Box sx={LABEL_OVERLAP_BOX}>
          <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
            ФИО:
          </Typography>
          <FieldInput
            fullWidth
            value={editedFields.respondentRepresentativeName || ''}
            onChange={(значение) => onFieldChange('respondentRepresentativeName', значение)}
            size="small"
            margin="dense"
            error={!isValidFio(editedFields.respondentRepresentativeName)}
            helperText={
              !isValidFio(editedFields.respondentRepresentativeName)
                ? 'ФИО: Фамилия Имя Отчество или Фамилия И.О.'
                : undefined
            }
          />
        </Box>
      </Grid>
    </Grid>
  </Box>
);

export default RespondentRepresentativeSection;
