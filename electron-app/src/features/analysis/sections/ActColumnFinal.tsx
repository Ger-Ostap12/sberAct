// Окно «Финальные СА»: у включения в РТК — взаимоисключающие виды акта,
// у инициирования — процедурные акты.
import React from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Checkbox,
  Chip,
  FormControlLabel,
  Grid,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { ApplicationKind, RecommendedActs, SelectedAct } from '@entities/act';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import {
  RTK_VARIANT_LABEL,
  rtkVariantsForEntity,
  type IntroducedProcedure,
  type RtkVariant,
} from '../lib/finalActs';
import { ActBulkButtons } from './actBulk';

interface Props {
  selectedActs: SelectedAct[];
  toggleActSelection: (actId: string) => void;
  setActSelections: (ids: string[], selected: boolean) => void;
  applicationKind: ApplicationKind;
  entityType: EntityType | null;
  debtorStatus: DebtorStatus | null;
  fnsCreditor: boolean;
  updateActRtkVariant: (actId: string, variant: RtkVariant) => void;
  /** Процедура, введённая судом: по ней подставляется вид акта ВКЛ в РТК. */
  introducedProcedure?: IntroducedProcedure | undefined;
  recommendationsApplied: boolean;
  recommendedActs?: RecommendedActs | undefined;
  shortText: boolean;
  setShortText: (v: boolean) => void;
}

const ActColumnFinal: React.FC<Props> = ({
  selectedActs,
  toggleActSelection,
  setActSelections,
  applicationKind,
  entityType,
  debtorStatus,
  fnsCreditor,
  updateActRtkVariant,
  introducedProcedure,
  recommendationsApplied,
  recommendedActs,
  shortText,
  setShortText,
}) => (
  <Grid item xs={12} md={4}>
    <Accordion defaultExpanded>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography variant="h6" sx={{ fontWeight: 'bold' }}>
          3. Финальные СА
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <ActBulkButtons
          category="final"
          label="Финальные СА"
          selectedActs={selectedActs}
          setActSelections={setActSelections}
          applicationKind={applicationKind}
          entityType={entityType}
          debtorStatus={debtorStatus}
          fnsCreditor={fnsCreditor}
          shortText={shortText}
          setShortText={setShortText}
        />
        <Box>
          {applicationKind === 'rtk'
            ? // Включение в РТК: виды акта взаимоисключающие, набор
              // гейтится типом лица, «За реестр» доступен обоим.
              rtkVariantsForEntity(entityType).map((variant) => {
                const act = selectedActs.find((a) => a.id === 'final_rtk_inclusion');
                const выбран = act?.selected && act.rtkVariant === variant;
                const рекомендован =
                  act?.selected && !!introducedProcedure && variant === introducedProcedure;
                return (
                  <Box key={variant} sx={{ mb: 1 }}>
                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={!!выбран}
                          onChange={() => updateActRtkVariant('final_rtk_inclusion', variant)}
                        />
                      }
                      label={
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <span>{RTK_VARIANT_LABEL[variant]}</span>
                          {рекомендован && (
                            <Chip
                              label="Рекомендуется"
                              size="small"
                              color="success"
                              sx={{ fontSize: '0.65rem', height: '18px' }}
                            />
                          )}
                        </Box>
                      }
                    />
                  </Box>
                );
              })
            : // Инициирование: процедурные акты, акта ВКЛ в РТК здесь нет.
              selectedActs
                .filter((act) => act.category === 'final' && act.id !== 'final_rtk_inclusion')
                .map((act) => {
                  const isRecommended =
                    recommendationsApplied && recommendedActs?.recommendedActIds?.includes(act.id);
                  return (
                    <Box key={act.id} sx={{ mb: 1 }}>
                      <FormControlLabel
                        control={
                          <Checkbox
                            checked={act.selected}
                            onChange={() => toggleActSelection(act.id)}
                          />
                        }
                        label={
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <span>{act.name}</span>
                            {isRecommended && (
                              <Chip
                                label="Рекомендуется"
                                size="small"
                                color="success"
                                sx={{ fontSize: '0.65rem', height: '18px' }}
                              />
                            )}
                          </Box>
                        }
                      />
                    </Box>
                  );
                })}
        </Box>
        {/* Отдельная резолютивная часть предусмотрена только для РТК. */}
        {applicationKind === 'rtk' && (
          <Box sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: 'divider' }}>
            <FormControlLabel
              control={
                <Checkbox checked={shortText} onChange={(e) => setShortText(e.target.checked)} />
              }
              label="Резолютивная часть"
            />
          </Box>
        )}
      </AccordionDetails>
    </Accordion>
  </Grid>
);

export default ActColumnFinal;
