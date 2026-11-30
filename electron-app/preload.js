const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
console.log('[preload] loaded');

// Хосты бэкенда. 127.0.0.1 первым: у юристов WSL нет, а его резолв стоит
// десятки миллисекунд на КАЖДОМ запросе.
const BASE_URLS = [
  'http://127.0.0.1:8000',
  'http://localhost:8000',
  'http://wsl.localhost:8000'
];

/** Хост, который уже отвечал: проверять остальные на каждом запросе незачем. */
let liveBase = null;

/** Токен доступа к бэкенду; пусто — бэкенд поднят снаружи и работает открыто. */
let apiToken = null;

function tokenHeaders(options) {
  if (apiToken === null) {
    try {
      apiToken = ipcRenderer.sendSync('sberact:api-token') || '';
    } catch (e) {
      apiToken = '';
    }
  }
  if (!apiToken) return options;
  const next = Object.assign({}, options || {});
  next.headers = Object.assign({}, next.headers || {}, { 'X-SberAct-Token': apiToken });
  return next;
}

/**
 * Запрос к бэкенду с переходом на следующий хост, если текущий молчит.
 *
 * Два правила, без которых перебор вредит:
 *   HTTP-отказ (4xx/5xx) — это ОТВЕТ, запрос дошёл. Перебор прекращаем, иначе
 *   наружу уедет ошибка последнего хоста вместо настоящей причины, а POST
 *   выполнится на сервере столько раз, сколько хостов в списке.
 *   Сетевой сбой на POST без ключа идемпотентности не повторяем на других
 *   хостах: запрос мог дойти и уже выполняться (см. shared/lib/jobKey.ts).
 */
async function fetchBackend(pathname, options, opts) {
  const method = ((options && options.method) || 'GET').toUpperCase();
  const retriable =
    method === 'GET' || method === 'HEAD' || (opts && opts.idempotent === true);
  const ordered = liveBase
    ? [liveBase, ...BASE_URLS.filter((b) => b !== liveBase)]
    : [...BASE_URLS];
  const withToken = tokenHeaders(options);
  let lastError;
  for (const base of ordered) {
    const url = `${base}${pathname}`;
    let res;
    try {
      res = await fetch(url, withToken);
    } catch (e) {
      lastError = e;
      console.warn('[preload] fetch failed for', url, e.message || e);
      if (base === liveBase) liveBase = null;
      if (!retriable) break; // запрос мог дойти — вторая попытка создаст дубль
      continue;
    }
    liveBase = base;
    if (!res.ok) {
      let text = '';
      try { text = await res.text(); } catch (_) {}
      // Тело кладём в текст: разбирает shared/lib/convertErrors.
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    return res;
  }
  throw lastError || new Error('All backend hosts failed');
}

console.log('[preload] Exposing electronAPI to renderer...');
try {
  contextBridge.exposeInMainWorld('electronAPI', {
  isReady: () => true,
  // Рендерер зовёт конвертер, LLM и журнал напрямую (services/webApi.ts).
  apiToken: () => { tokenHeaders(); return apiToken || ''; },
  diagnosticsRecord: entry => ipcRenderer.invoke('diagnostics:record', entry),
  diagnosticsSnapshot: () => ipcRenderer.invoke('diagnostics:snapshot'),
  diagnosticsSave: text => ipcRenderer.invoke('diagnostics:save', text),
  diagnosticsCopy: text => ipcRenderer.invoke('diagnostics:copy', text),
  onDiagnostic: callback => {
    let active = true;
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('diagnostic:event', listener);
    ipcRenderer.invoke('diagnostics:snapshot').then(snapshot => {
      if (active) for (const entry of snapshot.events || []) callback(entry);
    }).catch(() => undefined);
    return () => { active = false; ipcRenderer.removeListener('diagnostic:event', listener); };
  },
  // Файловые операции
  selectFile: () => ipcRenderer.invoke('select-file'),
  saveFile: (defaultName) => ipcRenderer.invoke('save-file', defaultName),

  // Чтение файлов
  readFile: (filePath) => {
    try {
      const buffer = fs.readFileSync(filePath);
      return buffer;
    } catch (error) {
      console.error('Error reading file:', error);
      throw error;
    }
  },

  // API для работы с документами
  analyzeDocument: async (input, llm) => {
    try {
      let blob;
      let fileName = 'document.docx';

      if (typeof input === 'string') {
        console.log('[preload] analyzeDocument(): reading file from path', input);
        const path = require('path');
        fileName = path.basename(input) || fileName;
        const ext = path.extname(fileName).toLowerCase();
        const mime = ext === '.pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        const fileContent = fs.readFileSync(input);
        blob = new Blob([fileContent], { type: mime });
      } else if (input && typeof input.arrayBuffer === 'function') {
        console.log('[preload] analyzeDocument(): got File/Blob from renderer');
        fileName = input.name || fileName;
        const ext = fileName.toLowerCase().endsWith('.pdf') ? '.pdf' : '.docx';
        const mime = ext === '.pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        const buffer = await input.arrayBuffer();
        blob = new Blob([new Uint8Array(buffer)], { type: mime });
      } else if (input instanceof Uint8Array) {
        console.log('[preload] analyzeDocument(): got Uint8Array');
        blob = new Blob([input], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      } else {
        throw new Error('Unsupported input for analyzeDocument');
      }

      const formData = new FormData();
      formData.append('document', blob, fileName);
      formData.append('llm', llm === false ? 'false' : 'true');

      console.log('[preload] POST /analyze-document');
      const response = await fetchBackend('/analyze-document', {
        method: 'POST',
        body: formData
      });

      if (!response.ok) {
        let bodyText = '';
        try { bodyText = await response.text(); } catch (e) {}
        console.error('[preload] analyzeDocument() error response:', response.status, bodyText);
        throw new Error(`HTTP ${response.status}: ${bodyText || 'Unknown error'}`);
      }

      const result = await response.json();
      console.log('[preload] analyzeDocument() OK');
      try {
        await ipcRenderer.invoke('set-extracted-data', result && result.data ? result.data : result);
      } catch (e) {
        // ignore
      }
      return result;
    } catch (error) {
      console.error('Error analyzing document:', error);
      throw error;
    }
  },

  generateDocument: async (requestData) => {
    try {

      if (!requestData.template_type || !requestData.data) {
        throw new Error('Missing template_type or data in requestData');
      }

      const response = await fetchBackend('/generate-document', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestData)
      });

      if (!response.ok) {
        throw new Error('HTTP ' + response.status + ': ' + await response.text());
      }

      return await response.json();
    } catch (error) {
      console.error('Error generating document:', error);
      throw error;
    }
  },

  getTemplates: async () => {
    try {
      const response = await fetchBackend('/templates');

      if (!response.ok) {
        throw new Error('HTTP ' + response.status + ': ' + await response.text());
      }

      return await response.json();
    } catch (error) {
      console.error('Error getting templates:', error);
      throw error;
    }
  },

  // Органы опеки Ростова по районам с бэкенда (GET /guardianship)
  getGuardianshipOffices: async () => {
    try {
      const response = await fetchBackend('/guardianship');
      if (!response.ok) {
        throw new Error('HTTP ' + response.status + ': ' + await response.text());
      }
      return await response.json();
    } catch (error) {
      console.error('Error getting guardianship offices:', error);
      throw error;
    }
  },

  // Единый реестр банков-кредиторов с бэкенда (GET /banks)
  getBanks: async () => {
    try {
      const response = await fetchBackend('/banks');
      if (!response.ok) {
        throw new Error('HTTP ' + response.status + ': ' + await response.text());
      }
      return await response.json();
    } catch (error) {
      console.error('Error getting banks:', error);
      throw error;
    }
  },

  downloadDocument: async (documentId) => {
    try {
      console.log('[preload] downloadDocument(): downloading document with ID:', documentId);
      return await ipcRenderer.invoke('download-document', documentId);
    } catch (error) {
      console.error('Error downloading document:', error);
      return { success: false, error: error.message };
    }
  },

  downloadAllDocuments: async (data) => {
    try {
      console.log('[preload] ========== downloadAllDocuments() CALLED ==========');
      console.log('[preload] downloadAllDocuments(): called with data:', data);
      console.log('[preload] downloadAllDocuments(): invoking IPC download-all-documents...');
      const result = await ipcRenderer.invoke('download-all-documents', data);
      console.log('[preload] downloadAllDocuments(): IPC result:', result);
      return result;
    } catch (error) {
      console.error('[preload] ERROR in downloadAllDocuments:', error);
      return { success: false, error: error.message };
    }
  },

  getDownloadPaths: async () => {
    try {
      console.log('[preload] getDownloadPaths(): getting download paths');
      return await ipcRenderer.invoke('get-download-paths');
    } catch (error) {
      console.error('Error getting download paths:', error);
      return { success: false, error: error.message };
    }
  },

  getExtractedData: () => ipcRenderer.invoke('get-extracted-data'),

  // --- OCR-конвертер (sidecar-процесс, живёт только на convert-шаге) ---
  // true = процессом управляет Electron (в браузере конвертер запущен постоянно,
  // и webApi отдаёт false — UI прячет управление процессом)
  converterManaged: true,
  converterStart: () => ipcRenderer.invoke('converter:start'),
  converterStop: () => ipcRenderer.invoke('converter:stop'),
  converterStatus: () => ipcRenderer.invoke('converter:status'),

  // Convert-шаг: HTTP только на наш бэкенд (:8000) — прокси /convert/* сам
  // ходит на порт конвертера, рендер о нём не знает.
  analyzeText: async (text, pageCount, llm) => {
    const response = await fetchBackend('/analyze-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, page_count: pageCount ?? null, llm: llm !== false })
    });
    return await response.json();
  },

  convertAnalyze: async (file) => {
    const formData = new FormData();
    formData.append('file', file, file.name || 'document.pdf');
    const response = await fetchBackend('/convert/analyze', { method: 'POST', body: formData });
    return await response.json();
  },

  // Просьба загрузить движок OCR заранее; нативному PDF он не нужен.
  converterWarmup: async () => {
    await fetchBackend('/convert/warmup', { method: 'POST' });
  },

  convertScan: async (file, flags, jobKey) => {
    const formData = new FormData();
    formData.append('file', file, file.name || 'document.pdf');
    Object.entries(flags || {}).forEach(([key, value]) => {
      if (value !== undefined) formData.append(key, String(value));
    });
    if (jobKey) formData.append('job_key', jobKey);
    const response = await fetchBackend(
      '/convert/scan',
      { method: 'POST', body: formData },
      { idempotent: Boolean(jobKey) }
    );
    return await response.json();
  },

  convertNative: async (file, jobKey) => {
    const formData = new FormData();
    formData.append('file', file, file.name || 'document.pdf');
    if (jobKey) formData.append('job_key', jobKey);
    const response = await fetchBackend(
      '/convert/native',
      { method: 'POST', body: formData },
      { idempotent: Boolean(jobKey) }
    );
    return await response.json();
  },

  convertStatus: async (jobId) => {
    const response = await fetchBackend(`/convert/status/${encodeURIComponent(jobId)}`);
    return await response.json();
  },

  convertHealth: async () => {
    const response = await fetchBackend('/convert/health');
    return await response.json();
  },

  convertProfile: async () => {
    const response = await fetchBackend('/convert/profile');
    return await response.json();
  },

  convertSettings: async () => {
    const response = await fetchBackend('/convert/settings');
    return await response.json();
  },

  // Сохранение той же настройки дважды ничего не меняет — повтор безопасен.
  convertSaveSettings: async (patch) => {
    const formData = new FormData();
    Object.entries(patch || {}).forEach(([key, value]) => {
      if (value !== undefined) formData.append(key, String(value));
    });
    const response = await fetchBackend(
      '/convert/settings',
      { method: 'POST', body: formData },
      { idempotent: true }
    );
    return await response.json();
  },

  // Отмена идемпотентна по смыслу: повторная просьба остановить ничего не ломает.
  convertCancel: async (jobId) => {
    const response = await fetchBackend(
      `/convert/cancel/${encodeURIComponent(jobId)}`,
      { method: 'POST' },
      { idempotent: true }
    );
    return await response.json();
  },

  // Повторный запуск доочистки конвертер отклоняет сам (409), так что ретрай
  // после сетевого сбоя второй прогон модели не создаст.
  convertPolish: async (jobId) => {
    const response = await fetchBackend(
      `/convert/polish/${encodeURIComponent(jobId)}`,
      { method: 'POST' },
      { idempotent: true }
    );
    return await response.json();
  },

  convertLog: async (jobId, tail) => {
    const query = tail ? `?tail=${tail}` : '';
    const response = await fetchBackend(`/convert/log/${encodeURIComponent(jobId)}${query}`);
    return await response.json();
  },

  convertDownload: async (jobId) => {
    const response = await fetchBackend(`/convert/download/${encodeURIComponent(jobId)}`);
    return await response.blob();
  },

  docxText: async (docx) => {
    const formData = new FormData();
    formData.append('document', docx, 'converted.docx');
    const response = await fetchBackend('/docx-text', { method: 'POST', body: formData });
    return await response.json();
  },

  docxApplyEdits: async (docx, editedText) => {
    const formData = new FormData();
    formData.append('document', docx, 'converted.docx');
    formData.append('edited_text', editedText);
    const response = await fetchBackend('/docx-apply-edits', { method: 'POST', body: formData });
    return await response.blob();
  },

  // Метод для открытия DevTools из рендерера
  toggleDevTools: () => ipcRenderer.invoke('toggle-devtools'),

  // Версия приложения из main-процесса (app.getVersion() = корневой package.json)
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),

  // --- Офлайн-обновление с флешки ---
  updatePickSource: () => ipcRenderer.invoke('update:pick-source'),
  updateAutoDetect: () => ipcRenderer.invoke('update:auto-detect'),
  updateCheck: (chosenPath) => ipcRenderer.invoke('update:check', chosenPath),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateApply: (opts) => ipcRenderer.invoke('update:apply', opts),
  // Подписки на прогресс/ошибки; возвращают функцию отписки.
  onUpdateProgress: (cb) => {
    const l = (_e, p) => cb(p);
    ipcRenderer.on('update:progress', l);
    return () => ipcRenderer.removeListener('update:progress', l);
  },
  onConverterProgress: (cb) => {
    const l = (_e, p) => cb(p);
    ipcRenderer.on('update:converter-progress', l);
    return () => ipcRenderer.removeListener('update:converter-progress', l);
  },
  onUpdateError: (cb) => {
    const l = (_e, p) => cb(p);
    ipcRenderer.on('update:error', l);
    return () => ipcRenderer.removeListener('update:error', l);
  }
});

// Добавляем глобальную функцию для открытия DevTools через консоль
// Можно вызвать в консоли браузера: openDevTools()
contextBridge.exposeInMainWorld('openDevTools', () => {
  console.log('[preload] Opening DevTools via console command');
  ipcRenderer.invoke('toggle-devtools');
});

  console.log('[preload] electronAPI exposed successfully');
  console.log('[preload] electronAPI exposed with methods:', Object.keys({
    fetch: true,
    selectFile: true,
    saveFile: true,
    analyzeDocument: true,
    generateDocument: true,
    getTemplates: true,
    downloadDocument: true,
    downloadAllDocuments: true,
    getDownloadPaths: true,
    getExtractedData: true,
    toggleDevTools: true
  }));
  console.log('[preload] Global function available: openDevTools() - call this in console to open DevTools');
} catch (error) {
  console.error('[preload] ERROR exposing electronAPI:', error);
}
