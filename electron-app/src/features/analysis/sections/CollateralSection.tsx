import { FieldInput } from '../components/FieldInput';
import React from 'react';
import {
  Box,
  Typography,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  IconButton,
  Grid,
  FormControl,
  Select,
  MenuItem,
  Button,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Collateral, CollateralType } from '../../../types';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

interface CollateralSectionProps {
  collaterals: Collateral[];
  onUpdate: (index: number, field: keyof Collateral, value: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
}

/**
 * Секция «Залог»: сворачиваемые карточки (Accordion) предметов залога с полями по
 * типу (недвижимость/авто/иное). По умолчанию свёрнуты — при большом числе залогов
 * экран не растягивается; разворачиваются кликом по шапке. Удаление в шапке не
 * триггерит разворот (stopPropagation).
 */
const CollateralSection: React.FC<CollateralSectionProps> = ({
  collaterals,
  onUpdate,
  onAdd,
  onRemove,
}) => (
  <Box sx={{ ...BLOCK_BOX_SX, width: '100%', mt: 2 }}>
    <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
      Залог
    </Typography>
    {collaterals.map((collateral: Collateral, index: number) => (
      <Accordion key={collateral.id} disableGutters sx={{ mb: 1 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-label={`Залог ${index + 1}`}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              pr: 1,
            }}
          >
            <Typography variant="subtitle1" sx={{ fontWeight: 'bold', color: 'primary.main' }}>
              Залог {index + 1}
              {collateral.objectName ? ` — ${collateral.objectName}` : ''}
            </Typography>
            <IconButton
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(index);
              }}
              aria-label="Удалить залог"
              sx={{ color: 'text.secondary' }}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <Grid container spacing={2}>
            {/* Описание предмета залога — только для типа «Иное».
                Для недвижимости/авто описание не показываем. */}
            {collateral.collateralType === 'other' &&
              collateral.otherDescription &&
              collateral.otherDescription.trim() && (
                <Grid item xs={12}>
                  <Box sx={LABEL_OVERLAP_BOX}>
                    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                      Описание предмета залога:
                    </Typography>
                    <FieldInput
                      fullWidth
                      multiline
                      rows={4}
                      size="small"
                      margin="dense"
                      value={collateral.otherDescription || ''}
                      onChange={(значение) => onUpdate(index, 'otherDescription', значение)}
                      placeholder="Описание предмета залога"
                    />
                  </Box>
                </Grid>
              )}
            <Grid item xs={12}>
              <Box sx={LABEL_OVERLAP_BOX}>
                <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                  Наименование объекта:
                </Typography>
                <FieldInput
                  fullWidth
                  size="small"
                  margin="dense"
                  value={collateral.objectName || ''}
                  onChange={(значение) => onUpdate(index, 'objectName', значение)}
                />
              </Box>
            </Grid>
            <Grid item xs={12}>
              <Box sx={LABEL_OVERLAP_BOX}>
                <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                  Залоговая стоимость:
                </Typography>
                <FieldInput
                  fullWidth
                  size="small"
                  margin="dense"
                  value={collateral.collateralValue || ''}
                  onChange={(значение) => onUpdate(index, 'collateralValue', значение)}
                  placeholder="0.00"
                />
              </Box>
            </Grid>
            <Grid item xs={12}>
              <Box sx={LABEL_OVERLAP_BOX}>
                <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                  Тип залога:
                </Typography>
                <FormControl fullWidth size="small" margin="dense">
                  <Select
                    value={collateral.collateralType || 'real_estate'}
                    onChange={(e) =>
                      onUpdate(index, 'collateralType', e.target.value as CollateralType)
                    }
                  >
                    <MenuItem value="real_estate">Недвижимость</MenuItem>
                    <MenuItem value="auto">Транспортное средство</MenuItem>
                    <MenuItem value="other">Иное</MenuItem>
                  </Select>
                </FormControl>
              </Box>
            </Grid>
            {collateral.collateralType === 'real_estate' && (
              <>
                <Grid item xs={12}>
                  <Box sx={LABEL_OVERLAP_BOX}>
                    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                      Кадастровый номер:
                    </Typography>
                    <FieldInput
                      fullWidth
                      size="small"
                      margin="dense"
                      value={collateral.cadastralNumber || ''}
                      onChange={(значение) => onUpdate(index, 'cadastralNumber', значение)}
                    />
                  </Box>
                </Grid>
                <Grid item xs={12}>
                  <Box sx={LABEL_OVERLAP_BOX}>
                    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                      Адрес:
                    </Typography>
                    <FieldInput
                      fullWidth
                      size="small"
                      margin="dense"
                      value={collateral.address || ''}
                      onChange={(значение) => onUpdate(index, 'address', значение)}
                    />
                  </Box>
                </Grid>
              </>
            )}
            {collateral.collateralType === 'auto' && (
              <>
                <Grid item xs={12}>
                  <Box sx={LABEL_OVERLAP_BOX}>
                    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                      VIN:
                    </Typography>
                    <FieldInput
                      fullWidth
                      size="small"
                      margin="dense"
                      value={collateral.vin || ''}
                      onChange={(значение) => onUpdate(index, 'vin', значение)}
                    />
                  </Box>
                </Grid>
                <Grid item xs={12}>
                  <Box sx={LABEL_OVERLAP_BOX}>
                    <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                      Марка / модель:
                    </Typography>
                    <FieldInput
                      fullWidth
                      size="small"
                      margin="dense"
                      value={collateral.brandModel || ''}
                      onChange={(значение) => onUpdate(index, 'brandModel', значение)}
                    />
                  </Box>
                </Grid>
              </>
            )}
          </Grid>
        </AccordionDetails>
      </Accordion>
    ))}
    <Button startIcon={<AddIcon />} onClick={onAdd} variant="outlined" size="small" sx={{ mt: 1 }}>
      Добавить залог
    </Button>
  </Box>
);

export default CollateralSection;
