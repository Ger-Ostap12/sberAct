import { FieldInput } from '../components/FieldInput';
import React from 'react';
import LlmFieldHint, { LlmHintPending } from '../../../shared/components/LlmFieldHint';
import {
  Box,
  Typography,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  IconButton,
  Grid,
  Button,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Obligation } from '../../../types';
import { toInputDate, fromInputDate } from '../../../shared/lib/dates';
import {
  LABEL_OVERLAP_BOX,
  LABEL_OVERLAP_SX,
  BLOCK_BOX_SX,
} from '../../../shared/styles/formStyles';

interface ObligationsSectionProps {
  obligations: Obligation[];
  onUpdate: (index: number, patch: Partial<Obligation>) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  /** Режим формы. В ипотеке добавляется период взыскания по обязательству (с/по). */
  mode?: 'bankruptcy' | 'mortgage';
}

/**
 * Секция «Обязательства»: список сворачиваемых карточек (Accordion). По умолчанию
 * каждая карточка свёрнута — при большом числе обязательств экран не растягивается;
 * разворачивается кликом по шапке (стрелка). Кнопка удаления в шапке не триггерит
 * разворот (stopPropagation).
 */
const ObligationsSection: React.FC<ObligationsSectionProps> = ({
  obligations,
  onUpdate,
  onAdd,
  onRemove,
  mode = 'bankruptcy',
}) => {
  const isMortgage = mode === 'mortgage';
  return (
    <Box sx={{ ...BLOCK_BOX_SX, mt: 3, width: '100%' }}>
      <Typography variant="h6" gutterBottom sx={{ mb: 2, color: 'primary.main' }}>
        Обязательства
      </Typography>
      {obligations.map((obligation: Obligation, index: number) => (
        <Accordion key={obligation.id} disableGutters sx={{ mb: 1 }}>
          <AccordionSummary
            expandIcon={<ExpandMoreIcon />}
            aria-label={`Обязательство ${index + 1}`}
          >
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
                Обязательство {index + 1}
                {obligation.contractNumber ? ` — № ${obligation.contractNumber}` : ''}
              </Typography>
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(index);
                }}
                aria-label="Удалить обязательство"
                sx={{ color: 'text.secondary' }}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
          </AccordionSummary>
          <AccordionDetails>
            <Grid container spacing={2}>
              <Grid item xs={12}>
                <Box sx={LABEL_OVERLAP_BOX}>
                  <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                    Номер договора:
                  </Typography>
                  <FieldInput
                    fullWidth
                    value={obligation.contractNumber || ''}
                    multiline
                    onChange={(значение) => onUpdate(index, { contractNumber: значение })}
                    size="small"
                    margin="dense"
                  />
                </Box>
              </Grid>
              <Grid item xs={12} sm={4}>
                <Box sx={LABEL_OVERLAP_BOX}>
                  <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                    Дата договора:
                    <LlmHintPending
                      field={`obligations[${index}].contractDate`}
                      block="obligations"
                    />
                  </Typography>
                  <FieldInput
                    fullWidth
                    type="date"
                    value={toInputDate(obligation.contractDate)}
                    onChange={(значение) =>
                      onUpdate(index, { contractDate: fromInputDate(значение) })
                    }
                    size="small"
                    margin="dense"
                    InputLabelProps={{
                      shrink: true,
                    }}
                  />
                  <LlmFieldHint field={`obligations[${index}].contractDate`} block="obligations" />
                </Box>
              </Grid>
              <Grid item xs={12}>
                <Box sx={LABEL_OVERLAP_BOX}>
                  <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                    Тип обязательства:
                  </Typography>
                  <FieldInput
                    fullWidth
                    value={obligation.obligationType || ''}
                    multiline
                    onChange={(значение) => onUpdate(index, { obligationType: значение })}
                    size="small"
                    margin="dense"
                  />
                </Box>
              </Grid>
              {/* Период взыскания по обязательству (с/по) — только в ипотеке. */}
              {isMortgage && (
                <>
                  <Grid item xs={12} sm={4}>
                    <Box sx={LABEL_OVERLAP_BOX}>
                      <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                        Период взыскания с:
                      </Typography>
                      <FieldInput
                        fullWidth
                        type="date"
                        value={toInputDate(obligation.collectionPeriodFrom)}
                        onChange={(значение) =>
                          onUpdate(index, { collectionPeriodFrom: fromInputDate(значение) })
                        }
                        size="small"
                        margin="dense"
                        InputLabelProps={{ shrink: true }}
                      />
                    </Box>
                  </Grid>
                  <Grid item xs={12} sm={4}>
                    <Box sx={LABEL_OVERLAP_BOX}>
                      <Typography variant="body2" sx={LABEL_OVERLAP_SX}>
                        Период взыскания по:
                      </Typography>
                      <FieldInput
                        fullWidth
                        type="date"
                        value={toInputDate(obligation.collectionPeriodTo)}
                        onChange={(значение) =>
                          onUpdate(index, { collectionPeriodTo: fromInputDate(значение) })
                        }
                        size="small"
                        margin="dense"
                        InputLabelProps={{ shrink: true }}
                      />
                    </Box>
                  </Grid>
                </>
              )}
            </Grid>
          </AccordionDetails>
        </Accordion>
      ))}
      <Button
        startIcon={<AddIcon />}
        onClick={onAdd}
        variant="outlined"
        size="small"
        sx={{ mt: 1 }}
      >
        Добавить обязательство
      </Button>
    </Box>
  );
};

export default ObligationsSection;
