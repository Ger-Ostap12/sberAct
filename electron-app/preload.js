"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
console.log('[preload] loaded');
/** Вызов по контракту: канала, которого нет в `src/shared/ipc.d.ts`, не будет. */
function invoke(channel, ...args) {
    return electron_1.ipcRenderer.invoke(channel, ...args);
}
/** Подписка на уведомление из main; возвращает функцию отписки. */
function subscribe(channel, handler) {
    const listener = (_event, payload) => handler(payload);
    electron_1.ipcRenderer.on(channel, listener);
    return () => electron_1.ipcRenderer.removeListener(channel, listener);
}
// HTTP живёт в main: адрес бэкенда и токен окну не нужны и не выдаются.
// Разрешённые ручки перечислены в backendRoutes.ts.
function backendRequest(descriptor) {
    return invoke('backend:request', descriptor);
}
const сообщение = (error) => (error instanceof Error ? error.message : String(error));
console.log('[preload] Exposing electronAPI to renderer...');
try {
    electron_1.contextBridge.exposeInMainWorld('electronAPI', {
        isReady: () => true,
        // Единственная дорога к бэкенду: путь проверяет main по белому списку.
        backendRequest,
        diagnosticsRecord: (entry) => invoke('diagnostics:record', entry),
        diagnosticsSnapshot: () => invoke('diagnostics:snapshot'),
        diagnosticsSave: (text) => invoke('diagnostics:save', text),
        diagnosticsCopy: (text) => invoke('diagnostics:copy', text),
        onDiagnostic: (callback) => {
            let active = true;
            const stop = subscribe('diagnostic:event', callback);
            invoke('diagnostics:snapshot')
                .then((snapshot) => {
                if (active)
                    for (const entry of snapshot.events || [])
                        callback(entry);
            })
                .catch(() => undefined);
            return () => {
                active = false;
                stop();
            };
        },
        // Файловые операции
        selectFile: () => invoke('select-file'),
        saveFile: (defaultName) => invoke('save-file', defaultName),
        // Чтение только того файла, который юрист выбрал диалогом: путь знает main,
        // рендер держит идентификатор.
        readFile: async (handle) => {
            const buffer = await invoke('file:read', handle && handle.id);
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
            }
            else if (input && typeof input.id === 'string') {
                const picked = input;
                fileName = picked.name || fileName;
                bytes = new Uint8Array(await invoke('file:read', picked.id));
            }
            else if (input instanceof Uint8Array) {
                bytes = input;
            }
            else if (input && typeof input.arrayBuffer === 'function') {
                const file = input;
                fileName = file.name || fileName;
                bytes = new Uint8Array(await file.arrayBuffer());
            }
            else {
                throw new Error('Unsupported input for analyzeDocument');
            }
            const type = fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : DOCX;
            const response = await backendRequest({
                path: '/analyze-document',
                method: 'POST',
                body: {
                    kind: 'multipart',
                    fields: [['llm', llm === false ? 'false' : 'true']],
                    files: [{ field: 'document', name: fileName, type, bytes }],
                },
            });
            const text = new TextDecoder().decode(response.bytes);
            if (response.status >= 400) {
                throw new Error(`HTTP ${response.status}: ${text || 'Unknown error'}`);
            }
            const result = JSON.parse(text);
            // Данные кладём в main, чтобы шаг анализа пережил перезагрузку окна.
            await invoke('set-extracted-data', result && result.data ? result.data : result).catch(() => undefined);
            return result;
        },
        downloadDocument: async (documentId) => {
            try {
                console.log('[preload] downloadDocument(): downloading document with ID:', documentId);
                return await invoke('download-document', documentId);
            }
            catch (error) {
                console.error('Error downloading document:', error);
                return { success: false, error: сообщение(error) };
            }
        },
        downloadAllDocuments: async (data) => {
            try {
                console.log('[preload] ========== downloadAllDocuments() CALLED ==========');
                console.log('[preload] downloadAllDocuments(): called with data:', data);
                console.log('[preload] downloadAllDocuments(): invoking IPC download-all-documents...');
                const result = await invoke('download-all-documents', data);
                console.log('[preload] downloadAllDocuments(): IPC result:', result);
                return result;
            }
            catch (error) {
                console.error('[preload] ERROR in downloadAllDocuments:', error);
                return { success: false, error: сообщение(error) };
            }
        },
        getDownloadPaths: async () => {
            try {
                console.log('[preload] getDownloadPaths(): getting download paths');
                return await invoke('get-download-paths');
            }
            catch (error) {
                console.error('Error getting download paths:', error);
                return { success: false, error: сообщение(error) };
            }
        },
        getExtractedData: () => invoke('get-extracted-data'),
        // --- OCR-конвертер (sidecar-процесс, живёт только на convert-шаге) ---
        // true = процессом управляет Electron (в браузере конвертер запущен постоянно,
        // и webApi отдаёт false — UI прячет управление процессом)
        converterManaged: true,
        converterStart: () => invoke('converter:start'),
        converterStop: () => invoke('converter:stop'),
        converterStatus: () => invoke('converter:status'),
        // Метод для открытия DevTools из рендерера
        toggleDevTools: () => invoke('toggle-devtools'),
        // Версия приложения из main-процесса (app.getVersion() = корневой package.json)
        getAppVersion: () => invoke('app:get-version'),
        // --- Офлайн-обновление с флешки ---
        updatePickSource: () => invoke('update:pick-source'),
        updateAutoDetect: () => invoke('update:auto-detect'),
        updateCheck: (chosenPath) => invoke('update:check', chosenPath),
        updateDownload: () => invoke('update:download'),
        updateApply: (opts) => invoke('update:apply', opts),
        // Подписки на прогресс/ошибки; возвращают функцию отписки.
        onUpdateProgress: (cb) => subscribe('update:progress', cb),
        onConverterProgress: (cb) => subscribe('update:converter-progress', cb),
        onUpdateError: (cb) => subscribe('update:error', cb),
    });
    // Добавляем глобальную функцию для открытия DevTools через консоль
    // Можно вызвать в консоли браузера: openDevTools()
    electron_1.contextBridge.exposeInMainWorld('openDevTools', () => {
        console.log('[preload] Opening DevTools via console command');
        void invoke('toggle-devtools');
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
        toggleDevTools: true,
    }));
    console.log('[preload] Global function available: openDevTools() - call this in console to open DevTools');
}
catch (error) {
    console.error('[preload] ERROR exposing electronAPI:', error);
}
//# sourceMappingURL=preload.js.map