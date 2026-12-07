// Рабочее место юриста: разбор заявления, правка полей и выбор актов.
// Здесь только сборка — правила формы живут в features/analysis/model.
import React, { useRef } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Grid,
  Typography,
} from '@mui/material';
import BackIcon from '@mui/icons-material/ArrowBack';
import { StepNavigation } from '@shared/components';
import type { DocumentData, ExtractedData } from '@entities/document';
import {
  FieldIssuesPanel,
  FormStateProvider,
  LlmChecksProgress,
  LlmChecksProvider,
  LlmHintsProgress,
  LlmHintsProvider,
  memoFields,
  useAnalysisForm,
} from '@features/analysis';
import { ActSelectionBlock } from './ui/ActSelectionBlock';
import { AnalysisWarnings } from './ui/AnalysisWarnings';
import { CaseSections } from './ui/CaseSections';
import { ContinueBar } from './ui/ContinueBar';
import { DocumentInfoCard } from './ui/DocumentInfoCard';
import { MoneySections } from './ui/MoneySections';
import { MortgageChoiceSections } from './ui/MortgageChoiceSections';
import { PartyListSections } from './ui/PartyListSections';
import { StatusSections } from './ui/StatusSections';

// Шапки проверки полей правок не читают: без мемоизации они перерисовываются
// на каждую принятую правку вместе с формой.
const Issues = memoFields(FieldIssuesPanel);
const ChecksProgress = memoFields(LlmChecksProgress);
const HintsProgress = memoFields(LlmHintsProgress);

interface DocumentAnalysisProps {
  documentData: DocumentData;
  extractedData?: ExtractedData | undefined;
  /** Номер фоновой проверки полей из ответа анализа. */
  llmCheckJobId?: string | undefined;
  /** Режим формы: 'bankruptcy' — полный функционал; 'mortgage' — без блоков
   *  управляющий/акты/залог/статус/взыскание, с созаёмщиком, поручителем и
   *  предметом ипотеки. */
  mode?: 'bankruptcy' | 'mortgage' | undefined;
  onAnalysisComplete: (data: ExtractedData) => void;
  onBack: () => void;
  onMainMenu?: (() => void) | undefined;
}

const DocumentAnalysis: React.FC<DocumentAnalysisProps> = ({
  documentData,
  extractedData,
  llmCheckJobId,
  mode = 'bankruptcy',
  onAnalysisComplete,
  onBack,
  onMainMenu,
}) => {
  const form = useAnalysisForm({
    documentData,
    extractedData,
    llmCheckJobId,
    mode,
    onAnalysisComplete,
  });
  const { data, acts, visible, errors, isMortgage, llm } = form;

  // Кнопка «Продолжить» внизу, а предупреждение о залоге — наверху: без
  // прокрутки юрист увидит только то, что ничего не произошло.
  const выборАктов = useRef<HTMLDivElement | null>(null);

  const продолжить = () => {
    if (!data || errors.mortgageAwardError || errors.substitutionError || errors.datesError) return;
    const безКарточек = form.missingCollateralCards();
    if (безКарточек.length > 0) {
      form.noticeMissingCollateral(безКарточек);
      выборАктов.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    form.submit();
  };

  if (form.form.analyzing) {
    return (
      <Box sx={{ textAlign: 'center', py: 8 }}>
        <CircularProgress size={64} sx={{ mb: 3 }} />
        <Typography variant="h5" gutterBottom>
          Анализируем документ...
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Извлекаем данные из заявления
        </Typography>
      </Box>
    );
  }

  if (form.form.error) {
    return (
      <Box sx={{ maxWidth: 600, mx: 'auto', textAlign: 'center' }}>
        <Alert severity="error" sx={{ mb: 3 }}>
          {form.form.error}
        </Alert>
        <Button variant="outlined" onClick={onBack} startIcon={<BackIcon />}>
          Вернуться к загрузке
        </Button>
      </Box>
    );
  }

  if (!data) return null;

  return (
    <FormStateProvider state={form.form} dispatch={form.dispatch}>
      <Box sx={{ width: '100%', maxWidth: 1600, mx: 'auto', px: 1 }}>
        <StepNavigation title="Анализ документа" onBack={onBack} onMainMenu={onMainMenu} />

        <Grid container spacing={3}>
          <DocumentInfoCard documentData={documentData} data={data} isMortgage={isMortgage} />

          {visible.warnings && <AnalysisWarnings data={data} />}

          {visible.actSelection && <ActSelectionBlock form={form} anchor={выборАктов} />}

          <Grid item xs={12}>
            <Card sx={{ width: '100%' }}>
              <CardContent sx={{ width: '100%', boxSizing: 'border-box' }}>
                <Typography variant="h6" gutterBottom>
                  Извлеченные данные
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                  Проверьте и при необходимости отредактируйте извлеченные данные
                </Typography>

                {/* Адресный список подозрительных полей от контракта поля: что
                    вычищено и что стоит сверить. Стоит первым — это то, что юрист
                    смотрит раньше остальной формы. */}
                <Issues issues={llm.issues} />

                <LlmChecksProvider
                  checks={llm.checks}
                  onApply={llm.applyValue}
                  documentName={documentData?.fileName}
                >
                  <LlmHintsProvider
                    rawText={data.rawText}
                    regexValues={llm.values}
                    enabled={isMortgage}
                    mortgageKind={acts.mortgageKind}
                  >
                    <ChecksProgress />
                    <HintsProgress />

                    <Grid container spacing={2} sx={{ width: '100%' }}>
                      <MortgageChoiceSections form={form} />
                      <CaseSections form={form} mode={mode} />
                      <StatusSections form={form} />
                      <PartyListSections form={form} mode={mode} />
                      <MoneySections form={form} mode={mode} />
                    </Grid>
                  </LlmHintsProvider>
                </LlmChecksProvider>
              </CardContent>
            </Card>
          </Grid>
        </Grid>

        <ContinueBar
          substitutionError={errors.substitutionError}
          mortgageChoiceError={isMortgage ? form.mortgageChoiceError : null}
          disabled={
            !acts.entityType ||
            !acts.collateralOption ||
            acts.selectedActs.filter((a) => a.selected).length === 0 ||
            Boolean(errors.mortgageAwardError) ||
            Boolean(errors.substitutionError) ||
            errors.datesError
          }
          onContinue={продолжить}
        />
      </Box>
    </FormStateProvider>
  );
};

export default DocumentAnalysis;
