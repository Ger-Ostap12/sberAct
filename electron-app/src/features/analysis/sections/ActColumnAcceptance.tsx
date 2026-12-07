// Окно «Принятие»: определение о принятии и варианты оставления без движения.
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
import { ActBulkButtons, actUnavailable } from './actBulk';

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

const ActColumnAcceptance: React.FC<Props> = ({
  selectedActs,
  toggleActSelection,
  setActSelections,
  applicationKind,
  entityType,
  debtorStatus,
  fnsCreditor,
  shortText,
  setShortText,
}) => (
  <Grid item xs={12} md={4}>
    <Accordion defaultExpanded>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography variant="h6" sx={{ fontWeight: 'bold' }}>
          1. Принятие
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <ActBulkButtons
          category="acceptance"
          label="Принятие"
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
          {selectedActs
            .filter((act) => act.category === 'acceptance')
            .map((act) => {
              // В инициировании залоговость задана папкой — отдельного акта нет.
              const недоступен = actUnavailable(act, applicationKind, fnsCreditor);
              return (
                <Box key={act.id} sx={{ mb: 2 }}>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={act.selected}
                        disabled={недоступен}
                        onChange={() => toggleActSelection(act.id)}
                      />
                    }
                    label={act.name}
                  />
                </Box>
              );
            })}
        </Box>
      </AccordionDetails>
    </Accordion>
  </Grid>
);

export default ActColumnAcceptance;
