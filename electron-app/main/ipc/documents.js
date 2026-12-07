"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDocumentIpc = registerDocumentIpc;
// Готовые акты: сохранение одного документа, архива и папки сохранения. Имена
// файлов считает бэкенд и кладёт в заголовок ответа.
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const apiToken = __importStar(require("../../apiToken"));
const ipcTyped_1 = require("../../ipcTyped");
const journal_1 = require("../journal");
const window_1 = require("../window");
// API для скачивания всех документов
// Имя файла из заголовка ответа. filename* читаем первым: в нём кириллица,
// а в обычном filename — её ASCII-замена для старых клиентов.
function fileNameFromDisposition(header, fallback) {
    const cd = header || '';
    const utf8 = cd.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8) {
        try {
            return decodeURIComponent((utf8[1] ?? '').trim());
        }
        catch (e) {
            return fallback;
        }
    }
    const plain = cd.match(/filename="?([^";]+)"?/i);
    return plain ? (plain[1] ?? '').trim() : fallback;
}
/** Диалог сохранения показывается поверх: свёрнутое или потерявшее фокус окно
 *  оставляет юриста без ответа на нажатие. */
function показатьОкно() {
    const окно = (0, window_1.requireWindow)();
    if (окно.isMinimized())
        окно.restore();
    окно.show();
    окно.focus();
    окно.setAlwaysOnTop(true);
    return окно;
}
function registerDocumentIpc() {
    /** Данные разбора переживают перезагрузку окна: держим их в main. */
    let extractedData = null;
    (0, ipcTyped_1.handle)('get-extracted-data', () => extractedData);
    // Версия приложения — единый источник: корневой package.json (его же берёт
    // electron-builder для инсталлятора и latest.yml). Показывается в шапке фронта.
    (0, ipcTyped_1.handle)('app:get-version', () => electron_1.app.getVersion());
    (0, ipcTyped_1.handle)('set-extracted-data', (_event, data) => {
        extractedData = data;
        return true;
    });
    // API для генерации документов
    // API для скачивания одного документа
    (0, ipcTyped_1.handle)('download-document', async (event, documentId) => {
        try {
            console.log(`[main] download-document: Starting download for document ID: ${documentId}`);
            const response = await fetch(`http://localhost:8000/download-document/${documentId}`, {
                headers: apiToken.headers(),
            });
            if (!response.ok) {
                const errorText = await response.text().catch(() => 'Unknown error');
                console.error(`[main] download-document: HTTP error ${response.status}: ${errorText}`);
                throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`);
            }
            console.log(`[main] download-document: Response received, content-type: ${response.headers.get('content-type')}`);
            // Получаем файл как blob
            const blob = await response.blob();
            const arrayBuffer = await blob.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            console.log(`[main] download-document: File loaded, size: ${buffer.length} bytes`);
            const окно = показатьОкно();
            // Имя акта считает бэкенд (подпись шаблона) и кладёт в заголовок.
            const suggestedName = fileNameFromDisposition(response.headers.get('content-disposition'), `Судебный_акт_${documentId}.docx`);
            const result = await electron_1.dialog.showSaveDialog(окно, {
                title: 'Сохранить документ',
                defaultPath: suggestedName,
                filters: [
                    { name: 'Word Documents', extensions: ['docx'] },
                    { name: 'All Files', extensions: ['*'] },
                ],
                properties: ['showOverwriteConfirmation'],
            });
            окно.setAlwaysOnTop(false);
            if (result && !result.canceled && result.filePath) {
                const filePath = result.filePath;
                console.log(`[main] download-document: Saving to: ${filePath}`);
                fs_1.default.writeFileSync(filePath, buffer);
                console.log(`[main] download-document: File saved successfully`);
                return { success: true, filePath: filePath };
            }
            console.log(`[main] download-document: Save dialog canceled`);
            return { success: false, error: 'Сохранение отменено пользователем' };
        }
        catch (error) {
            console.error('[main] download-document: Error:', error);
            return (0, journal_1.reportedFailure)(error, 'Не удалось сохранить документ.');
        }
    });
    (0, ipcTyped_1.handle)('download-all-documents', async (event, data) => {
        try {
            console.log(`[main] ========== download-all-documents IPC HANDLER CALLED ==========`);
            console.log(`[main] download-all-documents: Starting download with data:`, data);
            // ВСЕГДА показываем диалог сохранения, даже если указан download_path
            // Пользователь должен выбрать место сохранения через проводник
            const documentIds = data.document_ids || '';
            const ids = documentIds.split(',').filter((id) => id.trim());
            if (!ids || ids.length === 0) {
                throw new Error('Не указаны ID документов для скачивания');
            }
            console.log(`[main] download-all-documents: Document IDs: ${ids.join(', ')}`);
            // Получаем ZIP файл с сервера
            const response = await fetch('http://localhost:8000/download-all-documents', {
                method: 'POST',
                headers: apiToken.headers({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                    document_ids: documentIds,
                    download_path: '', // Всегда пустой, чтобы получить файл для диалога
                }),
            });
            if (!response.ok) {
                const errorText = await response.text().catch(() => 'Unknown error');
                console.error(`[main] download-all-documents: HTTP error ${response.status}: ${errorText}`);
                throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`);
            }
            // Скачиваем файл
            console.log(`[main] download-all-documents: Response received, downloading ZIP`);
            const blob = await response.blob();
            const arrayBuffer = await blob.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            // Имя архива считает бэкенд (ФИО должника + дата) и кладёт в заголовок.
            const suggestedName = fileNameFromDisposition(response.headers.get('content-disposition'), 'generated_documents.zip');
            console.log(`[main] download-all-documents: ZIP loaded, size: ${buffer.length} bytes`);
            const окно = показатьОкно();
            const result = await electron_1.dialog.showSaveDialog(окно, {
                title: 'Сохранить документы',
                defaultPath: suggestedName,
                filters: [
                    { name: 'ZIP Archives', extensions: ['zip'] },
                    { name: 'All Files', extensions: ['*'] },
                ],
                properties: ['showOverwriteConfirmation'],
            });
            окно.setAlwaysOnTop(false);
            if (result && !result.canceled && result.filePath) {
                const filePath = result.filePath;
                console.log(`[main] download-all-documents: Saving to: ${filePath}`);
                fs_1.default.writeFileSync(filePath, buffer);
                console.log(`[main] download-all-documents: ZIP saved successfully to: ${filePath}`);
                return { success: true, filePath: filePath };
            }
            console.log(`[main] download-all-documents: Save dialog canceled by user`);
            return { success: false, error: 'Сохранение отменено пользователем' };
        }
        catch (error) {
            console.error('[main] download-all-documents: Error:', error);
            return (0, journal_1.reportedFailure)(error, 'Не удалось сохранить архив.');
        }
    });
    // API для получения путей скачивания
    (0, ipcTyped_1.handle)('get-download-paths', async () => {
        try {
            const response = await fetch('http://localhost:8000/download-paths', {
                headers: apiToken.headers(),
            });
            if (!response.ok) {
                throw new Error('HTTP ' + response.status + ': ' + (await response.text()));
            }
            const result = await response.json();
            return result;
        }
        catch (error) {
            console.error('Error getting download paths:', error);
            return (0, journal_1.reportedFailure)(error, 'Не удалось получить папки сохранения.');
        }
    });
}
//# sourceMappingURL=documents.js.map