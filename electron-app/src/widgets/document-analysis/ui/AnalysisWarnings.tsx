// Расхождения двух способов разбора (regex против эмбеддингов и реквизитов).
// Каждое предупреждение стоит прямо перед тем блоком, который оно просит
// перепроверить.
import React from 'react';
import { Grid } from '@mui/material';
import {
  CollateralWarning,
  DebtorNameWarning,
  DocumentTypeWarning,
  EntityTypeWarning,
} from '@features/analysis';
import type { ExtractedData } from '@entities/document';

export const AnalysisWarnings: React.FC<{ data: ExtractedData | null }> = ({ data }) => (
  <>
    <Grid item xs={12}>
      <DocumentTypeWarning warning={data?.documentTypeWarning} />
    </Grid>
    <Grid item xs={12}>
      <DebtorNameWarning warning={data?.debtorNameWarning} />
    </Grid>
    <Grid item xs={12}>
      <EntityTypeWarning warning={data?.entityTypeWarning} />
    </Grid>
    <Grid item xs={12}>
      <CollateralWarning warning={data?.collateralWarning} />
    </Grid>
  </>
);
