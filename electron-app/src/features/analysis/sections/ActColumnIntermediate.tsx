// Окно «Промежуточные»: отложения под общей галкой, возвраты и продления.
import React from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Checkbox,
  FormControlLabel,
  Grid,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { ApplicationKind, SelectedAct } from '@entities/act';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import { POSTPONEMENT_IDS, groupState, nextGroupSelection } from '../lib/intermediateActs';
import { ActBulkButtons } from './actBulk';

interface Props {
  selectedActs: SelectedAct[];
  toggleActSelection: (actId: string) => void;
  setActSelections: (ids: string[], selected: boolean) => void;
  applicationKind: ApplicationKind;
  entityType: EntityType | null;
  debtorStatus: DebtorStatus | null;
  fnsCreditor: boolean;
  shortText: boolean;
  setShortText: (v: boolean) => void;
}

const ActColumnIntermediate: React.FC<Props> = ({
  selectedActs,
  toggleActSelection,
  setActSelections,
  applicationKind,
  entityType,
  debtorStatus,
  fnsCreditor,
  shortText,
  setShortText,
}) => {
  const состояниеОтложений = groupState(
    selectedActs.filter((act) => act.selected).map((act) => act.id),
  );

  return (
    <Grid item xs={12} md={4}>
      <Accordion defaultExpanded>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="h6" sx={{ fontWeight: 'bold' }}>
            2. Промежуточные
          </Typography>
        </AccordionSummary>
        <AccordionDetails>
          <ActBulkButtons
            category="intermediate"
            label="Промежуточные"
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
            {/* Отложение — два акта под общей галкой: она включает и
                          гасит оба, каждый при этом снимается по отдельности. */}
            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={состояниеОтложений === 'all'}
                    indeterminate={состояниеОтложений === 'some'}
                    onChange={() => {
                      const включить = nextGroupSelection(состояниеОтложений);
                      POSTPONEMENT_IDS.forEach((id) => {
                        const акт = selectedActs.find((a) => a.id === id);
                        if (акт && акт.selected !== включить) toggleActSelection(id);
                      });
                    }}
                  />
                }
                label="Отложение"
              />
              <Box sx={{ pl: 4 }}>
                {selectedActs
                  .filter((act) => POSTPONEMENT_IDS.includes(act.id))
                  .map((act) => (
                    <Box key={act.id}>
                      <FormControlLabel
                        control={
                          <Checkbox
                            checked={act.selected}
                            onChange={() => toggleActSelection(act.id)}
                          />
                        }
                        label={act.name}
                      />
                    </Box>
                  ))}
              </Box>
            </Box>
            {selectedActs
              .filter(
                (act) => act.category === 'intermediate' && !POSTPONEMENT_IDS.includes(act.id),
              )
              .map((act) => (
                <Box key={act.id} sx={{ mb: 2 }}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={act.selected}
                        onChange={() => toggleActSelection(act.id)}
                      />
                    }
                    label={act.name}
                  />
                </Box>
              ))}
          </Box>
        </AccordionDetails>
      </Accordion>
    </Grid>
  );
};

export default ActColumnIntermediate;
