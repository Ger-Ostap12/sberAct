// Что будет сформировано: пакет ипотеки или окна по каждому банкротному акту
// с их датами, плюс общий предпросмотр шаблона.
import React from 'react';
import {
  Card,
  CardContent,
  Divider,
  Grid,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Paper,
  Typography,
} from '@mui/material';
import DocumentIcon from '@mui/icons-material/Description';
import type { SelectedAct } from '@entities/act';
import type { MortgagePackageAct } from '@features/preview';
import type { ExtractedData } from '@entities/document';
import type { TemplateType } from '@shared/api';
import {
  DATE_FIELD_LABELS,
  TemplatePreview,
  dateFieldsForAct,
  formatMaybeDateTime,
} from '@features/preview';

interface Props {
  isMortgage: boolean;
  mortgageActs: MortgagePackageAct[];
  selectedActs: SelectedAct[];
  extractedData: ExtractedData;
  selectedTemplate: TemplateType;
  fieldValue: (name: string) => string;
}

export const ActsPreview: React.FC<Props> = ({
  isMortgage,
  mortgageActs,
  selectedActs,
  extractedData,
  selectedTemplate,
  fieldValue,
}) => (
  <Grid item xs={12} md={9}>
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Предварительный просмотр документа
        </Typography>

        <Paper
          sx={{
            p: 3,
            backgroundColor: 'grey.50',
            border: '1px solid',
            borderColor: 'grey.300',
          }}
        >
          <Grid container spacing={2}>
            {/* Ипотека: фиксированный пакет из 6 актов */}
            {isMortgage && (
              <Grid item xs={12}>
                <Card variant="outlined" sx={{ backgroundColor: 'common.white', width: '100%' }}>
                  <CardContent sx={{ pb: 2 }}>
                    <Typography variant="subtitle2" fontWeight="bold" gutterBottom>
                      Будут сформированы {mortgageActs.length} актов
                    </Typography>
                    <List dense>
                      {mortgageActs.map((act, i) => (
                        <ListItem key={act.id} sx={{ py: 0.25 }}>
                          <ListItemIcon sx={{ minWidth: 28 }}>
                            <DocumentIcon fontSize="small" color="primary" />
                          </ListItemIcon>
                          <ListItemText
                            primary={`${i + 1}. ${act.name}`}
                            primaryTypographyProps={{ variant: 'body2' }}
                          />
                        </ListItem>
                      ))}
                    </List>
                  </CardContent>
                </Card>
              </Grid>
            )}

            {/* Окна по каждому акту (банкротный каталог) */}
            {!isMortgage &&
              selectedActs.map((act) => {
                const fields = dateFieldsForAct(act);
                return (
                  <Grid key={act.id} item xs={12}>
                    <Card
                      variant="outlined"
                      sx={{
                        backgroundColor: 'common.white',
                        width: '100%',
                      }}
                    >
                      <CardContent sx={{ pb: 2 }}>
                        <Typography variant="subtitle2" fontWeight="bold" gutterBottom>
                          {act.name}
                        </Typography>
                        <Grid container spacing={2}>
                          {fields.map((key) => (
                            <Grid key={key} item xs={12} sm={6} lg={4}>
                              <Typography variant="body2">
                                <strong>{DATE_FIELD_LABELS[key]}:</strong>{' '}
                                {formatMaybeDateTime(fieldValue(key))}
                              </Typography>
                            </Grid>
                          ))}
                        </Grid>
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}

            {/* Старый превью-блок (общий контент) */}
            <Grid item xs={12}>
              <Divider sx={{ my: 1 }} />
              <TemplatePreview extractedData={extractedData} templateId={selectedTemplate.id} />
            </Grid>
          </Grid>
        </Paper>
      </CardContent>
    </Card>
  </Grid>
);
