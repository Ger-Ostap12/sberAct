import { FieldInput } from '../components/FieldInput';
import React from 'react';
import { Box, Typography, Grid, Card, MenuItem, TextField } from '@mui/material';
import { toInputDate, fromInputDate } from '../../../shared/lib/dates';
import { GuardianshipOffice } from '../../../shared/constants/guardianship';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

/** Слотов под детей столько же, сколько в шаблонах актов. */
const MAX_CHILDREN = 5;

interface FamilySectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
  /** Органы опеки по районам Ростова (GET /guardianship). */
  offices: GuardianshipOffice[];
}

const Текст: React.FC<{
  label: string;
  field: string;
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
  multiline?: boolean;
}> = ({ label, field, editedFields, onFieldChange, multiline }) => (
  <Box sx={LABEL_OVERLAP_BOX}>
    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
      {label}
    </Typography>
    <FieldInput
      fullWidth
      {...(multiline ? { multiline } : {})}
      value={editedFields[field] || ''}
      onChange={(значение) => onFieldChange(field, значение)}
      size="small"
      margin="dense"
    />
  </Box>
);

const Дата: React.FC<{
  label: string;
  field: string;
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
}> = ({ label, field, editedFields, onFieldChange }) => (
  <Box sx={LABEL_OVERLAP_BOX}>
    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
      {label}
    </Typography>
    <FieldInput
      fullWidth
      type="date"
      value={toInputDate(editedFields[field] || '')}
      onChange={(значение) => onFieldChange(field, fromInputDate(значение))}
      size="small"
      margin="dense"
      InputLabelProps={{ shrink: true }}
    />
  </Box>
);

/**
 * Секция «Семья должника» — только у самобанкрота. От неё зависят абзацы акта:
 * о браке, об иждивенцах, привлечение супруги и органа опеки. Пустые поля
 * означают «нет данных» — соответствующие абзацы в акт не попадают.
 *
 * Орган опеки определяется по району регистрации должника; улица может
 * относиться к двум районам, поэтому район остаётся выбором юриста.
 */
const FamilySection: React.FC<FamilySectionProps> = ({ editedFields, onFieldChange, offices }) => {
  const выбратьРайон = (district: string) => {
    onFieldChange('guardianshipDistrict', district);
    const office = offices.find((o) => o.district === district);
    onFieldChange('guardianshipName', office?.NAME || '');
    onFieldChange('guardianshipAddress', office?.ADDRESS || '');
  };

  // Показываем заполненные слоты и один пустой под следующего ребёнка.
  const заполнено = Array.from({ length: MAX_CHILDREN }, (_, i) => i + 1).filter((n) =>
    (editedFields[`childName_${n}`] || '').trim(),
  ).length;
  const слоты = Array.from({ length: Math.min(заполнено + 1, MAX_CHILDREN) }, (_, i) => i + 1);

  return (
    <Box sx={{ ...BLOCK_BOX_SX, mt: 3, width: '100%' }}>
      <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
        Семья должника
      </Typography>

      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        Супруг(а)
      </Typography>
      <Grid container spacing={2}>
        <Grid item xs={12}>
          <Текст
            label="ФИО супруга(и):"
            field="spouseName"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12} md={6}>
          <Дата
            label="Дата рождения:"
            field="spouseBirthDate"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12} md={6}>
          <Дата
            label="Дата заключения брака:"
            field="marriageDate"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12}>
          <Текст
            label="Адрес регистрации:"
            field="spouseAddress"
            multiline
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12} md={6}>
          <Текст
            label="Свидетельство о браке:"
            field="marriageCertificate"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12} md={6}>
          <Текст
            label="Кем выдано:"
            field="marriageAuthority"
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
      </Grid>

      <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
        Несовершеннолетние дети
      </Typography>
      {слоты.map((n) => (
        <Card key={n} sx={{ mb: 2, p: 2, border: '1px solid #e0e0e0' }}>
          <Grid container spacing={2}>
            <Grid item xs={12}>
              <Текст
                label={`ФИО ребёнка ${n}:`}
                field={`childName_${n}`}
                editedFields={editedFields}
                onFieldChange={onFieldChange}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <Дата
                label="Дата рождения:"
                field={`childBirthDate_${n}`}
                editedFields={editedFields}
                onFieldChange={onFieldChange}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <Дата
                label="Дата свидетельства:"
                field={`childCertificateDate_${n}`}
                editedFields={editedFields}
                onFieldChange={onFieldChange}
              />
            </Grid>
            <Grid item xs={12}>
              <Текст
                label="Свидетельство о рождении:"
                field={`childCertificate_${n}`}
                editedFields={editedFields}
                onFieldChange={onFieldChange}
              />
            </Grid>
          </Grid>
        </Card>
      ))}

      <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
        Орган опеки
      </Typography>
      <Grid container spacing={2}>
        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              Район Ростова-на-Дону:
            </Typography>
            <TextField
              select
              fullWidth
              size="small"
              margin="dense"
              value={editedFields.guardianshipDistrict || ''}
              onChange={(событие) => выбратьРайон(событие.target.value)}
              helperText={
                editedFields.guardianshipDistrictOptions
                  ? `Улица есть в нескольких районах: ${editedFields.guardianshipDistrictOptions}`
                  : undefined
              }
            >
              <MenuItem value="">—</MenuItem>
              {offices.map((office) => (
                <MenuItem key={office.district} value={office.district}>
                  {office.district}
                </MenuItem>
              ))}
            </TextField>
          </Box>
        </Grid>
        <Grid item xs={12}>
          <Текст
            label="Наименование:"
            field="guardianshipName"
            multiline
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
        <Grid item xs={12}>
          <Текст
            label="Адрес:"
            field="guardianshipAddress"
            multiline
            editedFields={editedFields}
            onFieldChange={onFieldChange}
          />
        </Grid>
      </Grid>
    </Box>
  );
};

export default FamilySection;
