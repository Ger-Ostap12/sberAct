import { FieldInput } from '../components/FieldInput';
import React from 'react';
import { Box, Typography, Grid, FormControl, Select, MenuItem } from '@mui/material';
import { Bank } from '../../../shared/constants/banks';
import { matchBankKey, isFnsCreditor, FNS_CREDITOR_KEY } from '../../../shared/lib/banks';
import FieldQualityMark from '../../../shared/components/FieldQualityMark';
import { FieldQuality } from '../../../types';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

interface CreditorSectionProps {
  editedFields: Record<string, string>;
  onFieldChange: (field: string, value: string) => void;
  onCreditorChange: (value: string) => void;
  /** Реестр банков с бэкенда (для выпадающего списка и распознавания). */
  banks: Bank[];
  /** Уровень доверия по полям (backend `fieldQuality`): поле уровня 'low'
   *  обводится и получает тултип с причиной. */
  fieldQuality?: Record<string, FieldQuality> | undefined;
  /** Режим формы. В ипотеке блок называется «Информация об истце». */
  mode?: 'bankruptcy' | 'mortgage' | undefined;
}

/**
 * Секция «Информация о кредиторе»/«Информация об истце»: выбор банка из справочника
 * (с автозаполнением) либо ручной ввод + адрес/ОГРН/ИНН.
 */
const CreditorSection: React.FC<CreditorSectionProps> = ({
  editedFields,
  onFieldChange,
  onCreditorChange,
  banks,
  fieldQuality,
  mode = 'bankruptcy',
}) => {
  const isMortgage = mode === 'mortgage';
  const party = isMortgage ? 'истца' : 'кредитора';
  return (
    <Box sx={{ ...BLOCK_BOX_SX, mb: 3 }}>
      <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
        {isMortgage ? 'Информация об истце' : 'Информация о кредиторе'}
      </Typography>
      <Grid container spacing={2}>
        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
              {isMortgage ? 'Истец:' : 'Кредитор:'}
            </Typography>
            <FormControl fullWidth size="small" margin="dense">
              <Select
                value={
                  matchBankKey(editedFields.creditorName, banks) ||
                  (isFnsCreditor(editedFields.creditorName)
                    ? FNS_CREDITOR_KEY
                    : editedFields.creditorName
                      ? 'OTHER'
                      : '')
                }
                onChange={(e) => onCreditorChange(e.target.value)}
                displayEmpty
              >
                <MenuItem value="">
                  <em>Выберите банк</em>
                </MenuItem>
                <MenuItem value={FNS_CREDITOR_KEY}>ФНС</MenuItem>
                {banks.map((bank) => (
                  <MenuItem key={bank.display} value={bank.display}>
                    {bank.display}
                  </MenuItem>
                ))}
                <MenuItem value="OTHER">
                  <em>Другой кредитор</em>
                </MenuItem>
              </Select>
            </FormControl>
            {!matchBankKey(editedFields.creditorName, banks) ? (
              <Box sx={{ mt: 1, ...LABEL_OVERLAP_BOX }}>
                <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                  {isMortgage ? 'Название истца:' : 'Название кредитора:'}
                </Typography>
                <FieldInput
                  fullWidth
                  value={editedFields.creditorName || ''}
                  multiline
                  onChange={(значение) => onFieldChange('creditorName', значение)}
                  size="small"
                  margin="dense"
                  placeholder="Введите название банка вручную"
                />
              </Box>
            ) : null}
          </Box>
        </Grid>

        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography
              variant="body2"
              sx={LABEL_OVERLAP_SX}
            >{`Юридический адрес ${party}:`}</Typography>
            <FieldQualityMark quality={fieldQuality?.creditorAddress}>
              <FieldInput
                fullWidth
                value={editedFields.creditorAddress || ''}
                multiline
                onChange={(значение) => onFieldChange('creditorAddress', значение)}
                size="small"
                margin="dense"
                placeholder="117312, г. Москва, ул. Вавилова, д. 19"
              />
            </FieldQualityMark>
          </Box>
        </Grid>

        {/* Почтовый адрес в заявлении не ищем: юрист вводит его сам, в акт он
          уходит отдельным маркером. */}
        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography
              variant="body2"
              sx={LABEL_OVERLAP_SX}
            >{`Почтовый адрес ${party}:`}</Typography>
            <FieldInput
              fullWidth
              value={editedFields.creditorPostalAddress || ''}
              multiline
              onChange={(значение) => onFieldChange('creditorPostalAddress', значение)}
              size="small"
              margin="dense"
              placeholder="109052, г. Москва, ул. Смирновская, д. 10, стр. 22"
            />
          </Box>
        </Grid>

        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>{`ОГРН ${party}:`}</Typography>
            <FieldQualityMark quality={fieldQuality?.creditorOgrn}>
              <FieldInput
                fullWidth
                value={editedFields.creditorOgrn || ''}
                onChange={(значение) => onFieldChange('creditorOgrn', значение)}
                size="small"
                margin="dense"
                placeholder="1027700132195"
              />
            </FieldQualityMark>
          </Box>
        </Grid>

        <Grid item xs={12}>
          <Box sx={LABEL_OVERLAP_BOX}>
            <Typography variant="body2" sx={LABEL_OVERLAP_SX}>{`ИНН ${party}:`}</Typography>
            <FieldQualityMark quality={fieldQuality?.creditorInn}>
              <FieldInput
                fullWidth
                value={editedFields.creditorInn || ''}
                onChange={(значение) => onFieldChange('creditorInn', значение)}
                size="small"
                margin="dense"
                placeholder="7707083893"
              />
            </FieldQualityMark>
          </Box>
        </Grid>
      </Grid>
    </Box>
  );
};

export default CreditorSection;
