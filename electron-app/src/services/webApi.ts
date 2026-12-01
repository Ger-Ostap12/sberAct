import { AnalysisResult, ExtractedData } from '../types';
import {
  ElectronAPI,
  GenerateDocumentRequest,
  GenerateDocumentResult,
  DownloadAllDocumentsRequest,
  DownloadResult,
  ConvertClassifyResult,
  ConvertScanFlags,
  ConvertJobStatus,
  ConverterStartResult,
  ConverterProcessStatus,
  DocxTextResult,
  LlmHintsStatus,
  LlmChecksStatus,
} from './electronApi';
import { backendError } from '../shared/lib/convertErrors';

// Прямые fetch к бэкенду — транспорт того же контракта, что и мост Electron.
// Название историческое: сейчас через него ходит ДЕСКТОП (конвертер, LLM,
// журнал), а браузерный режим закрыт — бэкенд страницу больше не отдаёт.

const BASE_URLS = ['http://127.0.0.1:8000', 'http://localhost:8000', 'http://wsl.localhost:8000'];

/** Хост, ответивший первым: дальше ходим сразу в него, без перебора. */
let liveBase: string | null = null;

/**
 * POST-пути, которые безопасно повторить: повторный вызов даёт ровно то же
 * состояние, что и один. Это переключатели жизненного цикла сайдкаров, а не
 * создание работы. Всё остальное (конвертация, анализ, генерация) от повтора
 * удваивает работу: сетевой сбой ПОСЛЕ того, как сервер принял запрос,
 * неотличим от сбоя до, а вторая попытка породит вторую задачу.
 */
const IDEMPOTENT_POST_PATHS = new Set(['/converter/start', '/converter/stop', '/llm/warmup']);

/** Простой, после которого сокет в пуле браузера может быть уже закрыт сервером. */
const STALE_SOCKET_AFTER_MS = 5000;

/** Время последнего успешного ответа; 0 — соединения ещё не было. */
let lastContactAt = 0;

/**
 * Токен доступа к бэкенду. В десктопе его выдаёт Electron и отдаёт через
 * preload; в dev бэкенд поднят снаружи и токена не требует.
 */
function withToken(options?: RequestInit): RequestInit | undefined {
  const токен = (
    window as unknown as { electronAPI?: { apiToken?: () => string } }
  ).electronAPI?.apiToken?.();
  if (!токен) return options;
  return {
    ...(options || {}),
    headers: { ...((options || {}).headers || {}), 'X-SberAct-Token': токен },
  };
}

/** Сброс запомненного хоста — для тестов. */
export function resetLiveBase(): void {
  liveBase = null;
  lastContactAt = 0;
}

/**
 * Прогрев соединения перед неповторяемым запросом.
 *
 * После простоя браузер переиспользует keep-alive сокет, который uvicorn уже
 * закрыл (timeout_keep_alive), и первый запрос падает без ответа — в консоли
 * это выглядит как «CORS policy: No Access-Control-Allow-Origin», хотя CORS
 * исправен и backend жив. Раньше это лечила вторая попытка на тот же хост, но
 * повторять создание задачи нельзя. Поэтому удар о протухший сокет принимает
 * на себя дешёвый GET, который повторить можно.
 */
async function warmConnection(): Promise<void> {
  try {
    await fetchBackend('/health');
  } catch {
    // Не достучались — пусть об этом сообщит основной запрос, а не прогрев.
  }
}

/**
 * Запрос к backend с перебором хостов.
 *
 * Перебор идёт ТОЛЬКО по сетевому отказу (fetch отклонён). HTTP-ошибка — это
 * ответ живого хоста, и она возвращается как есть: раньше 502 уводил перебор
 * дальше, наружу летела ошибка от последней базы (wsl.localhost), а настоящая
 * причина терялась — в консоли это выглядело как три разных сбоя вместо одного.
 *
 * Повтор с тем же options технически безопасен (FormData/Blob — не потоки,
 * fetch сериализует тело заново), но семантически — нет: см.
 * `IDEMPOTENT_POST_PATHS`.
 */
async function fetchBackend(
  pathname: string,
  options?: RequestInit,
  opts?: { idempotent?: boolean },
): Promise<Response> {
  const method = (options?.method ?? 'GET').toUpperCase();
  // GET/HEAD/DELETE идемпотентны по семантике HTTP; из POST — явный список и
  // запросы с ключом идемпотентности (job_key конвертера).
  const retriable =
    method === 'GET' ||
    method === 'HEAD' ||
    method === 'DELETE' ||
    IDEMPOTENT_POST_PATHS.has(pathname) ||
    opts?.idempotent === true;

  // Первый запрос после простоя рискует попасть на протухший сокет. Для
  // повторяемых это лечит вторая попытка, для остальных — прогрев.
  if (!retriable && lastContactAt && Date.now() - lastContactAt > STALE_SOCKET_AFTER_MS) {
    await warmConnection();
  }

  // Живой хост — первым, но остальные держим в запасе: он мог отвалиться.
  // Неповторяемый запрос запаса не получает: BASE_URLS — псевдонимы ОДНОГО
  // бэкенда, и уход на соседний даёт тот же дубль, что и вторая попытка.
  const ordered = liveBase
    ? retriable
      ? [liveBase, ...BASE_URLS.filter((b) => b !== liveBase)]
      : [liveBase]
    : [...BASE_URLS];
  const attemptsPerHost = retriable ? 2 : 1;
  let lastError: unknown;

  for (const base of ordered) {
    for (let attempt = 0; attempt < attemptsPerHost; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${base}${pathname}`, withToken(options));
      } catch (e) {
        lastError = e; // сетевой отказ: вторая попытка, затем следующий хост
        continue;
      }
      liveBase = base;
      lastContactAt = Date.now();
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        // Структурный detail конвертера ({code, message, hint}) разбираем здесь,
        // пока ответ в руках: иначе наружу уедет «[object Object]».
        throw backendError(res.status, text, `Запрос ${pathname} не удался`);
      }
      return res;
    }
    if (base === liveBase) liveBase = null; // хост молчит — ищем заново
  }

  throw lastError instanceof Error ? lastError : new Error('Backend недоступен');
}

/** Инициирует скачивание blob в браузере (папка «Загрузки»). */
function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Достаёт имя файла из Content-Disposition, иначе fallback. */
export function fileNameFromResponse(res: Response, fallback: string): string {
  const cd = res.headers.get('Content-Disposition') || '';
  // filename* читаем ПЕРВЫМ: в нём кириллица, а в обычном filename — её ASCII-замена.
  const utf8 = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8) return decodeURIComponent(utf8[1].trim());
  const match = cd.match(/filename="?([^";]+)"?/i);
  return match ? decodeURIComponent(match[1].trim()) : fallback;
}

const notSupported = (method: string) => () => {
  throw new Error(`${method} недоступен в браузере (только в десктоп-версии Electron)`);
};

export const webApi: ElectronAPI = {
  isReady: () => true,

  // Нативные диалоги недоступны в браузере: путь не выбираем, загрузка идёт через <input type=file>.
  selectFile: async () => null,
  saveFile: async () => null,
  readFile: notSupported('readFile') as unknown as ElectronAPI['readFile'],

  analyzeDocument: async (input: File | string, llm?: boolean): Promise<AnalysisResult> => {
    if (typeof input === 'string') {
      throw new Error(
        'В браузере анализ по пути к файлу недоступен — выберите файл через диалог загрузки',
      );
    }
    const formData = new FormData();
    formData.append('document', input, input.name);
    formData.append('llm', llm === false ? 'false' : 'true');
    const res = await fetchBackend('/analyze-document', { method: 'POST', body: formData });
    return res.json();
  },

  generateDocument: async (req: GenerateDocumentRequest): Promise<GenerateDocumentResult> => {
    const res = await fetchBackend('/generate-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    return res.json();
  },

  getTemplates: async () => {
    const res = await fetchBackend('/templates');
    return res.json();
  },

  getBanks: async () => {
    const res = await fetchBackend('/banks');
    return res.json();
  },

  getGuardianshipOffices: async () => {
    const res = await fetchBackend('/guardianship');
    return res.json();
  },

  downloadDocument: async (documentId: string): Promise<DownloadResult> => {
    try {
      const res = await fetchBackend(`/download-document/${documentId}`);
      const blob = await res.blob();
      triggerBrowserDownload(blob, fileNameFromResponse(res, `Судебный_акт_${documentId}.docx`));
      return { success: true };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : 'Ошибка скачивания' };
    }
  },

  downloadAllDocuments: async (data: DownloadAllDocumentsRequest): Promise<DownloadResult> => {
    try {
      const res = await fetchBackend('/download-all-documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const blob = await res.blob();
      triggerBrowserDownload(blob, fileNameFromResponse(res, 'generated_documents.zip'));
      return { success: true };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : 'Ошибка скачивания' };
    }
  },

  getDownloadPaths: async () => ({}),
  getExtractedData: async (): Promise<ExtractedData | null> => null,
  toggleDevTools: () => {
    /* В браузере DevTools открывается клавишей F12 — no-op. */
  },

  // ── Convert-шаг: те же /convert/*-прокси и /analyze-text, что и в Electron ──

  analyzeText: async (text: string, pageCount?: number, llm?: boolean): Promise<AnalysisResult> => {
    const res = await fetchBackend('/analyze-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, page_count: pageCount ?? null, llm: llm !== false }),
    });
    return res.json();
  },

  convertAnalyze: async (file: File): Promise<ConvertClassifyResult> => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    const res = await fetchBackend('/convert/analyze', { method: 'POST', body: formData });
    return res.json();
  },

  /** Просьба загрузить движок OCR заранее. Нативному PDF он не нужен. */
  converterWarmup: async (): Promise<void> => {
    await fetchBackend('/convert/warmup', { method: 'POST' });
  },

  convertScan: async (file: File, flags?: ConvertScanFlags, jobKey?: string) => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    // Флаги — form-поля конвертера; шлём только явно заданные (дефолты — его)
    Object.entries(flags ?? {}).forEach(([key, value]) => {
      if (value !== undefined) formData.append(key, String(value));
    });
    if (jobKey) formData.append('job_key', jobKey);
    // Повтор допустим только с ключом: иначе он запустит вторую конвертацию.
    const res = await fetchBackend(
      '/convert/scan',
      { method: 'POST', body: formData },
      { idempotent: Boolean(jobKey) },
    );
    return res.json();
  },

  convertNative: async (file: File, jobKey?: string) => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    if (jobKey) formData.append('job_key', jobKey);
    const res = await fetchBackend(
      '/convert/native',
      { method: 'POST', body: formData },
      { idempotent: Boolean(jobKey) },
    );
    return res.json();
  },

  convertStatus: async (jobId: string): Promise<ConvertJobStatus> => {
    const res = await fetchBackend(`/convert/status/${encodeURIComponent(jobId)}`);
    return res.json();
  },

  convertHealth: async () => {
    const res = await fetchBackend('/convert/health');
    return res.json();
  },

  convertProfile: async () => {
    const res = await fetchBackend('/convert/profile');
    return res.json();
  },

  convertSettings: async () => {
    const res = await fetchBackend('/convert/settings');
    return res.json();
  },

  // Сохранение той же настройки дважды ничего не меняет — повтор безопасен.
  convertSaveSettings: async (patch) => {
    const formData = new FormData();
    Object.entries(patch).forEach(([key, value]) => {
      if (value !== undefined) formData.append(key, String(value));
    });
    const res = await fetchBackend(
      '/convert/settings',
      { method: 'POST', body: formData },
      { idempotent: true },
    );
    return res.json();
  },

  // Отмена идемпотентна по смыслу: повторная просьба остановить ничего не ломает.
  convertCancel: async (jobId: string) => {
    const res = await fetchBackend(
      `/convert/cancel/${encodeURIComponent(jobId)}`,
      { method: 'POST' },
      { idempotent: true },
    );
    return res.json();
  },

  // Повторный запуск доочистки конвертер отклоняет сам (409), так что ретрай
  // после сетевого сбоя второй прогон модели не создаст.
  convertPolish: async (jobId: string) => {
    const res = await fetchBackend(
      `/convert/polish/${encodeURIComponent(jobId)}`,
      { method: 'POST' },
      { idempotent: true },
    );
    return res.json();
  },

  convertLog: async (jobId: string, tail?: number) => {
    const query = tail ? `?tail=${tail}` : '';
    const res = await fetchBackend(`/convert/log/${encodeURIComponent(jobId)}${query}`);
    return res.json();
  },

  convertDownload: async (jobId: string): Promise<Blob> => {
    const res = await fetchBackend(`/convert/download/${encodeURIComponent(jobId)}`);
    return res.blob();
  },

  docxText: async (docx: Blob): Promise<DocxTextResult> => {
    const formData = new FormData();
    formData.append('document', docx, 'converted.docx');
    const res = await fetchBackend('/docx-text', { method: 'POST', body: formData });
    return res.json();
  },

  docxApplyEdits: async (docx: Blob, editedText: string): Promise<Blob> => {
    const formData = new FormData();
    formData.append('document', docx, 'converted.docx');
    formData.append('edited_text', editedText);
    const res = await fetchBackend('/docx-apply-edits', { method: 'POST', body: formData });
    return res.blob();
  },

  // В браузере процессом конвертера управляет БЭКЕНД (/converter/*): браузер
  // сам процессы запускать не умеет, а требование — «только фронт + бек»,
  // без третьего терминала.
  converterManaged: true,

  converterStart: async (): Promise<ConverterStartResult> => {
    try {
      const res = await fetchBackend('/converter/start', { method: 'POST' });
      return (await res.json()) as ConverterStartResult;
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : 'Конвертер недоступен',
      };
    }
  },

  converterStop: async () => {
    try {
      const res = await fetchBackend('/converter/stop', { method: 'POST' });
      return (await res.json()) as { ok: boolean };
    } catch {
      return { ok: false };
    }
  },

  converterStatus: async (): Promise<ConverterProcessStatus> => {
    try {
      const res = await fetchBackend('/converter/status');
      return (await res.json()) as ConverterProcessStatus;
    } catch {
      return { running: false, healthy: false };
    }
  },

  // --- Теневые LLM-подсказки. Всегда через бэкенд (он владеет жизненным
  //     циклом сайдкара и поднимает его сам), никогда напрямую в конвертер.
  // Прогрев модели «на упреждение». Ответ приходит сразу, работа идёт в
  // фоне сайдкара; результат нас не интересует — важно лишь, что к моменту
  // первой подсказки веса уже в памяти.
  llmWarmup: async (): Promise<void> => {
    try {
      await fetchBackend('/llm/warmup', { method: 'POST' });
    } catch {
      // Прогрев — оптимизация. Не поднялся сайдкар или нет модели — работаем
      // как раньше, просто медленнее. Тревожить юриста здесь нечем.
    }
  },

  llmHintsStart: async (
    rawText: string,
    regex: Record<string, string>,
    mortgageKind?: string,
  ): Promise<{ job_id: string }> => {
    const res = await fetchBackend('/llm/hints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText, regex, mortgageKind }),
    });
    return (await res.json()) as { job_id: string };
  },

  llmHintsStatus: async (jobId: string): Promise<LlmHintsStatus> => {
    const res = await fetchBackend(`/llm/hints/${encodeURIComponent(jobId)}`);
    return (await res.json()) as LlmHintsStatus;
  },

  llmChecksStatus: async (jobId: string): Promise<LlmChecksStatus> => {
    const res = await fetchBackend(`/llm/checks/${encodeURIComponent(jobId)}`);
    return (await res.json()) as LlmChecksStatus;
  },

  journalAppend: async (rows: unknown[]): Promise<void> => {
    try {
      await fetchBackend('/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
    } catch {
      /* журнал — вспомогательный: его отказ не должен мешать работе юриста */
    }
  },

  journalText: async (): Promise<string> => {
    const res = await fetchBackend('/journal');
    return res.text();
  },

  llmChecksCancel: async (jobId: string): Promise<void> => {
    try {
      await fetchBackend(`/llm/checks/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
    } catch {
      /* отмена «лучшее усилие»: сторож простоя всё равно выгрузит сайдкар */
    }
  },

  llmHintsCancel: async (jobId: string): Promise<void> => {
    // Отмена — «лучшее усилие»: если не дошла, сторож простоя всё равно
    // выгрузит сайдкар. Ронять из-за неё интерфейс незачем.
    try {
      await fetchBackend(`/llm/hints/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
    } catch {
      /* игнорируем */
    }
  },

  // В браузере нет Electron: версия из сборочной переменной (иначе метка «dev»).
  getAppVersion: async (): Promise<string> => process.env.REACT_APP_VERSION || 'dev',
};

export async function getBackendDiagnostics(): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetchBackend('/diagnostics', { signal: controller.signal });
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
