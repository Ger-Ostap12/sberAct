// Предпросмотр перед генерацией: шаблон и его поля, список актов с датами,
// кнопка генерации и итог. Логика генерации и скачивания — в хуках фичи.
import React from 'react';
import { Box, Button, CircularProgress, Grid, Paper, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/CheckCircle';
import { StepNavigation } from '@shared/components';
import type { TemplateType } from '@shared/api';
import type { ExtractedData } from '@entities/document';
import {
  buildMortgagePackage,
  parseSelectedActs,
  useDownloadDocument,
  useGenerateDocument,
} from '@features/preview';
import { ActsPreview } from './ui/ActsPreview';
import { GenerationResultCard } from './ui/GenerationResultCard';
import { TemplateCard } from './ui/TemplateCard';

interface DocumentPreviewProps {
  extractedData: ExtractedData;
  /** Разбор ДО правок юриста — для журнала правок (7.13). */
  parsedSnapshot?: ExtractedData | undefined;
  /** Имя исходного заявления: по нему строки журнала собираются в дело. */
  documentName?: string | undefined;
  selectedTemplate: TemplateType;
  onDocumentGenerated: (documentPath: string) => void;
  onBack: () => void;
  onNewDocument: () => void;
}

const DocumentPreview: React.FC<DocumentPreviewProps> = ({
  extractedData,
  parsedSnapshot,
  documentName,
  selectedTemplate,
  onDocumentGenerated,
  onBack,
  onNewDocument,
}) => {
  const { isGenerating, generationResult, generate } = useGenerateDocument(
    extractedData,
    selectedTemplate,
    onDocumentGenerated,
    parsedSnapshot,
    documentName,
  );
  const { isDownloading, downloadMessage, download, dismissMessage } = useDownloadDocument();

  const fieldValue = (name: string) => extractedData.fields[name] || 'Не указано';

  // Ипотека не пользуется каталогом актов: пакет фиксированный, а выбранные
  // акты заполняет только банкротный блок выбора. Без этой ветки предпросмотр
  // показывал чужие акты либо пустоту.
  const поля = extractedData.fields as Record<string, unknown> | undefined;
  const isMortgage = поля?.documentCategory === 'mortgage';
  const mortgageActs = buildMortgagePackage({
    mortgageKind: extractedData.mortgageKind,
    fields: extractedData.fields as Record<string, string | undefined>,
  });

  return (
    <Box sx={{ width: '100%', maxWidth: 1600, mx: 'auto', px: 1 }}>
      <StepNavigation title="Предварительный просмотр" onBack={onBack} onMainMenu={onNewDocument} />

      <Grid container spacing={3}>
        <TemplateCard selectedTemplate={selectedTemplate} fieldValue={fieldValue} />
        <ActsPreview
          isMortgage={isMortgage}
          mortgageActs={mortgageActs}
          selectedActs={parseSelectedActs(поля?.selectedActsData).filter((a) => a?.selected)}
          extractedData={extractedData}
          selectedTemplate={selectedTemplate}
          fieldValue={fieldValue}
        />
      </Grid>

      {!generationResult && (
        <Box sx={{ textAlign: 'center', mt: 4 }}>
          <Button
            variant="contained"
            size="large"
            onClick={generate}
            disabled={isGenerating}
            startIcon={isGenerating ? <CircularProgress size={20} /> : <CheckIcon />}
            sx={{ px: 4 }}
          >
            {isGenerating ? 'Генерируем документ...' : 'Сгенерировать документ'}
          </Button>
        </Box>
      )}

      {generationResult && (
        <GenerationResultCard
          generationResult={generationResult}
          downloadMessage={downloadMessage}
          dismissMessage={dismissMessage}
          isDownloading={isDownloading}
          onDownload={() => download(generationResult)}
          onRetry={generate}
          onNewDocument={onNewDocument}
        />
      )}

      {isGenerating && (
        <Paper sx={{ p: 3, mt: 3, textAlign: 'center' }}>
          <CircularProgress sx={{ mb: 2 }} />
          <Typography variant="body1">Генерируем судебный акт...</Typography>
          <Typography variant="body2" color="text.secondary">
            Это может занять несколько секунд
          </Typography>
        </Paper>
      )}
    </Box>
  );
};

export default DocumentPreview;
