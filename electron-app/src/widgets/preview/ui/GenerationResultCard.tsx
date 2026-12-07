// Итог генерации: что получилось, замечания, скачивание или повтор.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/CheckCircle';
import DocumentIcon from '@mui/icons-material/Description';
import DownloadIcon from '@mui/icons-material/Download';
import { ErrorNotice } from '@shared/components';
import type { DownloadMessage, GenerationState } from '@features/preview';

interface Props {
  generationResult: GenerationState;
  downloadMessage: DownloadMessage | null;
  dismissMessage: () => void;
  isDownloading: boolean;
  onDownload: () => void;
  onRetry: () => void;
  onNewDocument: () => void;
}

export const GenerationResultCard: React.FC<Props> = ({
  generationResult,
  downloadMessage,
  dismissMessage,
  isDownloading,
  onDownload,
  onRetry,
  onNewDocument,
}) => (
  <Card sx={{ mt: 4 }}>
    <CardContent>
      {generationResult.success ? (
        <Box sx={{ textAlign: 'center' }}>
          <CheckIcon sx={{ fontSize: 64, color: 'success.main', mb: 2 }} />
          <Typography variant="h5" gutterBottom color="success.main">
            {generationResult.count
              ? `${generationResult.count} документов успешно сгенерированы!`
              : 'Документ успешно сгенерирован!'}
          </Typography>
          <Typography variant="body1" sx={{ mb: 3 }}>
            {generationResult.count
              ? 'Все документы готовы к скачиванию'
              : 'Судебный акт готов к скачиванию'}
          </Typography>

          {/* Замечания к результату генерации */}
          {generationResult.warnings && generationResult.warnings.length > 0 && (
            <Alert severity="warning" sx={{ mb: 3, textAlign: 'left' }}>
              <Typography variant="body2" sx={{ fontWeight: 'bold', mb: 1 }}>
                Замечания к генерации:
              </Typography>
              {generationResult.warnings.map((warning) => (
                <Typography key={warning} variant="body2" component="div">
                  • {warning}
                </Typography>
              ))}
            </Alert>
          )}

          {/* Показываем список сгенерированных документов */}
          {generationResult.documents && (
            <Box sx={{ mb: 3, textAlign: 'left' }}>
              <Typography variant="h6" gutterBottom>
                Сгенерированные документы:
              </Typography>
              <List>
                {Object.entries(
                  generationResult.documents as Record<
                    string,
                    { name: string; document_id: string }
                  >,
                ).map(([key, doc]: [string, { name: string; document_id: string }]) => (
                  <ListItem key={key} sx={{ py: 1 }}>
                    <ListItemIcon>
                      <DocumentIcon color="primary" />
                    </ListItemIcon>
                    <ListItemText primary={doc.name} secondary={`ID: ${doc.document_id}`} />
                  </ListItem>
                ))}
              </List>
            </Box>
          )}

          {downloadMessage && (
            <Alert severity={downloadMessage.type} sx={{ mb: 2 }} onClose={dismissMessage}>
              {downloadMessage.type === 'error' ? (
                <ErrorNotice error={downloadMessage.text} />
              ) : (
                downloadMessage.text
              )}
            </Alert>
          )}

          <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              size="large"
              onClick={onDownload}
              disabled={isDownloading}
              startIcon={isDownloading ? <CircularProgress size={20} /> : <DownloadIcon />}
              sx={{ px: 4 }}
            >
              {isDownloading
                ? 'Скачивание...'
                : generationResult.count
                  ? 'Скачать все документы'
                  : 'Скачать документ'}
            </Button>

            <Button
              variant="outlined"
              size="large"
              onClick={onNewDocument}
              startIcon={<AddIcon />}
              sx={{ px: 4 }}
            >
              Создать новый документ
            </Button>
          </Box>
        </Box>
      ) : (
        <Box sx={{ textAlign: 'center' }}>
          <Alert severity="error" sx={{ mb: 3 }}>
            <ErrorNotice error={generationResult.failure || generationResult.error} />
          </Alert>
          <Button variant="outlined" onClick={onRetry} startIcon={<CheckIcon />}>
            Попробовать снова
          </Button>
        </Box>
      )}
    </CardContent>
  </Card>
);
