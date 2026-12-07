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
  memoFields,
} from '@features/analysis';
import type { ExtractedData } from '@entities/document';

// Предупреждения меняются только вместе с разбором, не с правкой поля.
const DocumentType = memoFields(DocumentTypeWarning);
const DebtorName = memoFields(DebtorNameWarning);
const EntityType = memoFields(EntityTypeWarning);
const Collateral = memoFields(CollateralWarning);

export const AnalysisWarnings: React.FC<{ data: ExtractedData | null }> = ({ data }) => (
  <>
    <Grid item xs={12}>
      <DocumentType warning={data?.documentTypeWarning} />
    </Grid>
    <Grid item xs={12}>
      <DebtorName warning={data?.debtorNameWarning} />
    </Grid>
    <Grid item xs={12}>
      <EntityType warning={data?.entityTypeWarning} />
    </Grid>
    <Grid item xs={12}>
      <Collateral warning={data?.collateralWarning} />
    </Grid>
  </>
);
