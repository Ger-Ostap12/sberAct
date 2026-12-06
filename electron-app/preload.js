const { contextBridge, ipcRenderer } = require('electron');
console.log('[preload] loaded');

// HTTP живёт в main: адрес бэкенда и токен окну не нужны и не выдаются.
// Разрешённые ручки перечислены в backendRoutes.js.
function backendRequest(descriptor) {
  return ipcRenderer.invoke('backend:request', descriptor);
}

console.log('[preload] Exposing electronAPI to renderer...');
try {
  contextBridge.exposeInMainWorld('electronAPI', {
  isReady: () => true,
  // Единственная дорога к бэкенду: путь проверяет main по белому списку.
  backendRequest,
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

  // Чтение только того файла, который юрист выбрал диалогом: путь знает main,
  // рендер держит идентификатор.
  readFile: async (handle) => {
    const buffer = await ipcRenderer.invoke('file:read', handle && handle.id);
    return new Uint8Array(buffer);
  },

  // Разбор заявления: байты собираем здесь, запрос выполняет main.
  analyzeDocument: async (input, llm) => {
    const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    let fileName = 'document.docx';
    let bytes;

    if (typeof input === 'string') {
      // Путь больше не принимаем: иначе окно снова сможет читать что угодно.
      throw new Error('analyzeDocument ждёт файл или выбор из диалога, не путь');
    } else if (input && typeof input.id === 'string') {
      fileName = input.name || fileName;
      bytes = new Uint8Array(await ipcRenderer.invoke('file:read', input.id));
    } else if (input && typeof input.arrayBuffer === 'function') {
      fileName = input.name || fileName;
      bytes = new Uint8Array(await input.arrayBuffer());
    } else if (input instanceof Uint8Array) {
      bytes = input;
    } else {
      throw new Error('Unsupported input for analyzeDocument');
    }

    const type = fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : DOCX;
    const response = await backendRequest({
      path: '/analyze-document',
      method: 'POST',
      body: {
        kind: 'multipart',
        fields: [['llm', llm === false ? 'false' : 'true']],
        files: [{ field: 'document', name: fileName, type, bytes }]
      }
    });
    const text = new TextDecoder().decode(response.bytes);
    if (response.status >= 400) {
      throw new Error(`HTTP ${response.status}: ${text || 'Unknown error'}`);
    }
    const result = JSON.parse(text);
    // Данные кладём в main, чтобы шаг анализа пережил перезагрузку окна.
    await ipcRenderer.invoke('set-extracted-data', result && result.data ? result.data : result)
      .catch(() => undefined);
    return result;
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
