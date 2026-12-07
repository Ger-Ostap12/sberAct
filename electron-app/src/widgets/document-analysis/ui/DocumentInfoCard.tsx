// Шапка формы: какой файл разобран и чем его счёл разбор.
import React from 'react';
import { Box, Card, CardContent, Chip, Divider, Grid, Typography } from '@mui/material';
import { documentTypeLabel, type DocumentData, type ExtractedData } from '@entities/document';

interface Props {
  documentData: DocumentData;
  data: ExtractedData | null;
  isMortgage: boolean;
}

export const DocumentInfoCard: React.FC<Props> = ({ documentData, data, isMortgage }) => (
  <Grid item xs={12}>
    <Card>
      <CardContent sx={{ textAlign: 'center' }}>
        <Typography variant="h6" gutterBottom>
          Информация о документе
        </Typography>
        <Box sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Файл: {documentData.fileName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Размер: {(documentData.fileSize / 1024 / 1024).toFixed(2)} MB
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Дата загрузки: {documentData.uploadDate.toLocaleDateString('ru-RU')}
          </Typography>
        </Box>

        <Divider sx={{ my: 2 }} />

        <Box sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            Тип документа:
          </Typography>
          <Chip
            label={
              isMortgage
                ? 'Ипотека'
                : documentTypeLabel(data?.documentType, data?.applicationKind === 'self_bankruptcy')
            }
            color="primary"
            size="small"
          />
        </Box>
      </CardContent>
    </Card>
  </Grid>
);
