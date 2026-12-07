import { ErrorNotice } from '@shared/components';
import { AppFailure, toAppFailure } from '@shared/api';
import React, { useCallback, useState } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  Alert,
  CircularProgress,
  Paper,
} from '@mui/material';
import UploadIcon from '@mui/icons-material/CloudUpload';
import FileIcon from '@mui/icons-material/Description';
import { useDropzone } from 'react-dropzone';
import { AnalysisResult } from '@shared/api';
import { DocumentData } from '@entities/document';
import { analyzeDocument } from '@entities/document';
import { llmWarmup } from '@entities/llm-check';
import { getElectronAPI, hasElectronAPI, selectFile } from '@shared/desktop';
import { isLlmHintsEnabled } from '@shared/lib';

interface DocumentUploadProps {
  onDocumentUploaded: (data: DocumentData, analysisResult?: AnalysisResult) => void;
  /** PDF идёт на convert-шаг (OCR + предпросмотр), а не сразу в анализ. */
  onPdfSelected?: (file: File) => void;
}

/**
 * Прогрев LLM «на упреждение», в момент, когда файл принят.
 *
 * Замер: первый документ после запуска платит ~80 секунд только за подъём
 * весов модели с диска. Ставить эту цену перед первой подсказкой незачем —
 * юрист в это время всё равно ждёт разбор (DOCX) или конвертацию (PDF), и
 * прогрев успевает пройти незаметно.
 *
 * Намеренно НЕ ждём ответа и не показываем ошибок: это оптимизация, а не
 * условие работы. Выключенная в настройках проверка не греет ничего — иначе
 * выключатель врал бы про нагрузку.
 */
const warmLlmAhead = (): void => {
  if (!isLlmHintsEnabled()) return;
  void llmWarmup();
};

const DocumentUpload: React.FC<DocumentUploadProps> = ({ onDocumentUploaded, onPdfSelected }) => {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | AppFailure | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      const file = acceptedFiles[0];
      if (!file) return;

      // Проверяем тип файла (.docx или .pdf)
      const nameLower = file.name.toLowerCase();
      if (!nameLower.endsWith('.docx') && !nameLower.endsWith('.pdf')) {
        setError('Поддерживаются только файлы формата .docx и .pdf');
        return;
      }

      warmLlmAhead();

      // PDF — через OCR-конвертер (convert-шаг). Прогрев sidecar убран намеренно:
      // ConvertScreen монтируется сразу за onPdfSelected и сам зовёт converterStart,
      // так что выигрыш был нулевой, а параллельные вызовы плодили гонку на бэкенде
      // и глушили ошибку старта в .catch().
      if (nameLower.endsWith('.pdf') && onPdfSelected) {
        setError(null);
        setUploadedFile(file);
        onPdfSelected(file);
        return;
      }

      setError(null);
      setUploadedFile(file);
      setIsAnalyzing(true);

      try {
        // Анализируем документ (Electron — через мост, браузер — через webApi/fetch)
        const analysisResult = await analyzeDocument(file);

        if (analysisResult.success) {
          const documentData: DocumentData = {
            filePath: file.name,
            fileName: file.name,
            fileSize: file.size,
            uploadDate: new Date(),
          };

          onDocumentUploaded(documentData, analysisResult);
        } else {
          setError(toAppFailure(analysisResult, 'Не удалось проанализировать документ.'));
        }
      } catch (err) {
        // Запись в журнал делает ErrorNotice по тому же отказу: он там же
        // получает номер сбоя, который показывает юристу.
        setError(toAppFailure(err, 'Не удалось проанализировать документ.'));
      } finally {
        setIsAnalyzing(false);
      }
    },
    [onDocumentUploaded, onPdfSelected],
  );

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    // dropzone ждёт обработчик без промиса: разбор идёт сам, окно его не ждёт.
    onDrop: (acceptedFiles: File[]) => void onDrop(acceptedFiles),
    // Файл чужого формата дропзона отбрасывает сама, и раньше это проходило
    // молча: юрист бросал скан и не получал ни ошибки, ни разбора.
    onDropRejected: () => setError('Поддерживаются только файлы формата .docx и .pdf'),
    accept: {
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'application/pdf': ['.pdf'],
    },
    multiple: false,
  });

  const handleManualUpload = async () => {
    // Браузер: диалога по пути нет (webApi.selectFile всегда null — кнопка молча
    // «не работала»). Открываем системный выбор файла через input дропзоны;
    // выбранный файл идёт обычным onDrop-потоком (валидация + анализ).
    if (!hasElectronAPI()) {
      open();
      return;
    }
    try {
      // Electron: системный диалог в main; окно получает id файла, не путь.
      const picked = await selectFile();
      if (picked) {
        warmLlmAhead();
        // PDF — на convert-шаг: байты читает main, окно отдаёт их как File
        if (picked.name.toLowerCase().endsWith('.pdf') && onPdfSelected) {
          const bytes = await getElectronAPI().readFile(picked);
          // Копия в свой буфер: File принимает только представление над
          // ArrayBuffer, а байты из IPC типизованы как ArrayBufferLike.
          const file = new File([new Uint8Array(bytes).buffer], picked.name, {
            type: 'application/pdf',
          });
          setError(null);
          setUploadedFile(file);
          onPdfSelected(file);
          return;
        }

        // Сразу запускаем анализ выбранного файла
        setIsAnalyzing(true);
        setError(null);

        const analysisResult = await analyzeDocument(picked);

        if (analysisResult.success) {
          const fileName = picked.name;
          const documentData: DocumentData = {
            filePath: fileName,
            fileName,
            fileSize: 0,
            uploadDate: new Date(),
          };
          onDocumentUploaded(documentData, analysisResult);
        } else {
          setError(toAppFailure(analysisResult, 'Не удалось проанализировать документ.'));
        }
      }
    } catch (err) {
      setError(toAppFailure(err, 'Не удалось выбрать файл.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 800, mx: 'auto' }}>
      <Typography variant="h4" component="h1" gutterBottom align="center" sx={{ mb: 4 }}>
        Загрузка заявления
      </Typography>

      <Typography variant="body1" color="text.secondary" align="center" sx={{ mb: 4 }}>
        Загрузите заявление в формате Word (.docx) или PDF для анализа. Генерация актов — в формате
        .docx
      </Typography>

      {error && (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          // Повтор того же файла: отказ сети или сервиса чаще всего разовый, и
          // заставлять юриста заново искать документ в диалоге незачем.
          action={
            uploadedFile && !isAnalyzing ? (
              <Button size="small" onClick={() => void onDrop([uploadedFile])}>
                Повторить
              </Button>
            ) : undefined
          }
        >
          <ErrorNotice error={error} />
        </Alert>
      )}

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <div {...getRootProps()}>
            <Box
              sx={{
                border: '2px dashed',
                borderColor: isDragActive ? 'primary.main' : 'grey.300',
                borderRadius: 2,
                p: 4,
                textAlign: 'center',
                cursor: 'pointer',
                backgroundColor: isDragActive ? 'primary.light' : 'grey.100',
                transition: 'all 0.2s ease-in-out',
                '&:hover': {
                  borderColor: 'primary.main',
                  backgroundColor: 'primary.light',
                },
              }}
            >
              <input {...getInputProps()} />

              {uploadedFile ? (
                <Box
                  sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', mb: 2 }}
                >
                  <FileIcon sx={{ fontSize: 48, color: 'primary.main', mr: 2 }} />
                  <Box>
                    <Typography variant="h6" component="div">
                      {uploadedFile.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {((uploadedFile?.size || 0) / 1024 / 1024).toFixed(2)} MB
                    </Typography>
                  </Box>
                </Box>
              ) : (
                <UploadIcon sx={{ fontSize: 64, color: 'primary.main', mb: 2 }} />
              )}

              <Typography variant="h6" component="div" gutterBottom>
                {isDragActive
                  ? 'Отпустите файл здесь'
                  : 'Перетащите файл сюда или нажмите для выбора'}
              </Typography>

              <Typography variant="body2" color="text.secondary">
                Поддерживаются файлы .docx и .pdf
              </Typography>
            </Box>
          </div>
        </CardContent>
      </Card>

      <Box sx={{ textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Или выберите файл вручную
        </Typography>

        <Button
          variant="outlined"
          size="large"
          onClick={handleManualUpload}
          disabled={isAnalyzing}
          startIcon={isAnalyzing ? <CircularProgress size={20} /> : null}
        >
          {isAnalyzing ? 'Анализ...' : 'Выбрать файл'}
        </Button>
      </Box>

      {isAnalyzing && (
        <Paper sx={{ p: 3, mt: 3, textAlign: 'center' }}>
          <CircularProgress sx={{ mb: 2 }} />
          <Typography variant="body1">Анализируем документ...</Typography>
          <Typography variant="body2" color="text.secondary">
            Это может занять несколько секунд
          </Typography>
        </Paper>
      )}
    </Box>
  );
};

export default DocumentUpload;
