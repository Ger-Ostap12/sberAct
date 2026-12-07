import DiagnosticIcon from '@mui/icons-material/Assignment';
import { DiagnosticDialog } from '@shared/components';
import { DiagnosticsBoundary } from '@shared/components';
import { initializeDiagnostics, setRemoteDiagnostics } from '@shared/lib';
import React, { useEffect, useRef, useState } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import {
  CssBaseline,
  Box,
  Container,
  Typography,
  AppBar,
  Toolbar,
  IconButton,
  Tooltip,
} from '@mui/material';
import DocumentIcon from '@mui/icons-material/LocalOffer';
import DevToolsIcon from '@mui/icons-material/BugReport';
import UpdateIcon from '@mui/icons-material/SystemUpdateAlt';
import SettingsIcon from '@mui/icons-material/Settings';
import { DocumentUpload } from '@features/upload';
import { DocumentAnalysis } from '@features/analysis';
import { DocumentPreview } from '@features/preview';
import { ConvertScreen } from '@features/convert';
import { CategorySelection } from '@features/category';
import { CollectionStub } from '@features/category';
import { AnalysisResult, TemplateType } from '@shared/api';
import { DocumentCategory, DocumentData, ExtractedData } from '@entities/document';
import { pickTemplate } from './templates';
import { getAppVersion, hasElectronAPI } from '@shared/desktop';
import { toggleDevTools } from '@shared/desktop';
import { getBackendDiagnostics } from '@shared/api';
import { UpdateDialog } from '@features/update';
import { SettingsDialog } from '@features/settings';

const theme = createTheme({
  palette: {
    primary: {
      main: '#1976d2',
    },
    secondary: {
      main: '#dc004e',
    },
    background: {
      default: '#f5f5f5',
    },
  },
  typography: {
    fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
    h4: {
      fontWeight: 600,
    },
  },
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 8,
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 12,
          boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
        },
      },
    },
  },
});

function App() {
  const [currentStep, setCurrentStep] = useState<
    'upload' | 'convert' | 'category' | 'collection-stub' | 'analysis' | 'preview'
  >('upload');
  /** Режим экрана анализа: банкротство (полная форма) или ипотека (без банкротных
   *  блоков, с созаёмщиком/поручителем/недвижимостью). Задаётся в меню категорий. */
  const [analysisMode, setAnalysisMode] = useState<'bankruptcy' | 'mortgage'>('bankruptcy');
  const [documentData, setDocumentData] = useState<DocumentData | null>(null);
  const [extractedData, setExtractedData] = useState<ExtractedData | null>(null);
  // Снимок разбора ДО правок юриста: журнал правок (7.13) сравнивает с ним то,
  // что ушло в акт. Без снимка сравнивать не с чем — форма правит тот же объект.
  const parsedSnapshot = useRef<ExtractedData | null>(null);
  // Номер фоновой LLM-проверки: её ставит бэкенд при анализе, форма не ждёт.
  const [llmCheckJobId, setLlmCheckJobId] = useState<string | undefined>(undefined);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateType | null>(null);
  /** PDF, ожидающий OCR-конвертации (шаг convert). */
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [appVersion, setAppVersion] = useState<string>('');
  const [updateOpen, setUpdateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  useEffect(() => {
    // Журнал сам до бэкенда не ходит: источник сводки сервисов даём сверху.
    setRemoteDiagnostics(getBackendDiagnostics);
    return initializeDiagnostics();
  }, []);

  useEffect(() => {
    getAppVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(''));
  }, []);

  const handleDocumentUploaded = (data: DocumentData, analysisResult?: AnalysisResult) => {
    setDocumentData(data);
    if (analysisResult?.data) {
      setExtractedData(analysisResult.data);
      parsedSnapshot.current = JSON.parse(JSON.stringify(analysisResult.data));
    }
    setLlmCheckJobId(analysisResult?.llmCheckJobId);
    // После анализа показываем меню выбора категории (до формы полей).
    setCurrentStep('category');
  };

  // Выбор категории в меню: банкротство/ипотека → форма в нужном режиме,
  // взыскание → заглушка «в разработке».
  const handleCategorySelected = (category: DocumentCategory) => {
    if (category === 'collection') {
      setCurrentStep('collection-stub');
      return;
    }
    setAnalysisMode(category === 'mortgage' ? 'mortgage' : 'bankruptcy');
    setCurrentStep('analysis');
  };

  // PDF идёт через конвертер: сначала предпросмотр с правкой, потом анализ
  const handlePdfSelected = (file: File) => {
    setPdfFile(file);
    setCurrentStep('convert');
  };

  const handleConvertComplete = (result: AnalysisResult) => {
    if (!pdfFile) return;
    handleDocumentUploaded(
      {
        filePath: pdfFile.name,
        fileName: pdfFile.name,
        fileSize: pdfFile.size,
        uploadDate: new Date(),
      },
      result,
    );
  };

  const handleAnalysisComplete = (data: ExtractedData) => {
    setExtractedData(data);
    // Шаблон судебного акта подбирается автоматически, но выбор категории «Ипотека»
    // в первом окне побеждает авто-классификацию (analysisMode = mortgage → ипотека).
    setSelectedTemplate(
      pickTemplate(data, analysisMode === 'mortgage' ? 'mortgage' : 'bankruptcy'),
    );
    setCurrentStep('preview');
  };

  // Путь готового акта наружу не нужен: его показывает и сохраняет сам экран
  // предпросмотра. Ранее он лежал в состоянии App и не читался никем.
  const handleDocumentGenerated = () => {};

  const resetToUpload = () => {
    setCurrentStep('upload');
    setAnalysisMode('bankruptcy');
    setDocumentData(null);
    setExtractedData(null);
    setSelectedTemplate(null);
    setPdfFile(null);
    // Конвертер намеренно НЕ гасим: его убивает сторож простоя на бэкенде
    // (CONVERTER_IDLE_TIMEOUT_S). Остановка отсюда означала холодный старт с
    // загрузкой LLM на КАЖДОМ следующем заявлении.
  };

  const handleOpenDevTools = () => {
    toggleDevTools();
  };

  const renderCurrentStep = () => {
    switch (currentStep) {
      case 'upload':
        return (
          <DocumentUpload
            onDocumentUploaded={handleDocumentUploaded}
            onPdfSelected={handlePdfSelected}
          />
        );
      case 'convert':
        return (
          <ConvertScreen
            file={pdfFile!}
            onComplete={handleConvertComplete}
            onBack={resetToUpload}
          />
        );
      case 'category':
        return (
          <CategorySelection
            extractedData={extractedData || undefined}
            onSelect={handleCategorySelected}
            onBack={resetToUpload}
          />
        );
      case 'collection-stub':
        return <CollectionStub onBack={() => setCurrentStep('category')} />;
      case 'analysis':
        return (
          <DocumentAnalysis
            documentData={documentData!}
            extractedData={extractedData || undefined}
            llmCheckJobId={llmCheckJobId}
            mode={analysisMode}
            onAnalysisComplete={handleAnalysisComplete}
            onBack={() => setCurrentStep('category')}
            onMainMenu={resetToUpload}
          />
        );
      case 'preview':
        return (
          <DocumentPreview
            extractedData={extractedData!}
            parsedSnapshot={parsedSnapshot.current || undefined}
            documentName={documentData?.fileName}
            selectedTemplate={selectedTemplate!}
            onDocumentGenerated={handleDocumentGenerated}
            onBack={() => setCurrentStep('analysis')}
            onNewDocument={resetToUpload}
          />
        );
      default:
        return (
          <DocumentUpload
            onDocumentUploaded={handleDocumentUploaded}
            onPdfSelected={handlePdfSelected}
          />
        );
    }
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box sx={{ flexGrow: 1 }}>
        <AppBar
          position="static"
          elevation={0}
          sx={{ backgroundColor: 'white', color: 'primary.main' }}
        >
          <Toolbar>
            <DocumentIcon sx={{ mr: 2, fontSize: 32 }} />
            <Typography variant="h4" component="div" sx={{ fontWeight: 600 }}>
              SberAct Document Generator
            </Typography>
            {appVersion && (
              <Typography
                variant="body2"
                sx={{ ml: 1.5, color: 'text.secondary', fontWeight: 500 }}
              >
                v{appVersion}
              </Typography>
            )}
            <Box sx={{ flexGrow: 1 }} />
            {hasElectronAPI() && (
              <Tooltip title="Проверить обновления с флешки">
                <IconButton color="inherit" onClick={() => setUpdateOpen(true)} sx={{ ml: 1 }}>
                  <UpdateIcon />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip title="Настройки">
              <IconButton color="inherit" onClick={() => setSettingsOpen(true)} sx={{ ml: 1 }}>
                <SettingsIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title="Диагностика и отчёт об ошибке">
              <IconButton
                color="inherit"
                onClick={() => setDiagnosticsOpen(true)}
                aria-label="Диагностика"
              >
                <DiagnosticIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title="Открыть консоль разработчика (F12)">
              <IconButton color="inherit" onClick={handleOpenDevTools} sx={{ ml: 2 }}>
                <DevToolsIcon />
              </IconButton>
            </Tooltip>
          </Toolbar>
        </AppBar>

        <DiagnosticDialog open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
        <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />

        <UpdateDialog
          open={updateOpen}
          onClose={() => setUpdateOpen(false)}
          currentVersion={appVersion}
        />

        <Container maxWidth="lg" sx={{ mt: 4, mb: 4 }}>
          {/* Без границы любая ошибка рендера размонтирует дерево, и юрист
              получает пустое окно без следов — проверено сквозным тестом. */}
          <DiagnosticsBoundary onReset={resetToUpload} operation={'Шаг: ' + currentStep}>
            {renderCurrentStep()}
          </DiagnosticsBoundary>
        </Container>
      </Box>
    </ThemeProvider>
  );
}

export default App;
