"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFileIpc = registerFileIpc;
// Файлы, выбранные системным диалогом: путь остаётся в main, окно получает
// только идентификатор.
const electron_1 = require("electron");
const ipcTyped_1 = require("../../ipcTyped");
const pickedFiles_1 = require("../../pickedFiles");
const window_1 = require("../window");
function registerFileIpc() {
    const pickedFiles = (0, pickedFiles_1.createPickedFiles)();
    // IPC handlers
    (0, ipcTyped_1.handle)('select-file', async () => {
        const result = await electron_1.dialog.showOpenDialog((0, window_1.requireWindow)(), {
            properties: ['openFile'],
            filters: [
                { name: 'Заявления (Word и PDF)', extensions: ['docx', 'pdf'] },
                { name: 'Word Documents', extensions: ['docx'] },
                { name: 'PDF', extensions: ['pdf'] },
                { name: 'All Files', extensions: ['*'] },
            ],
        });
        if (!result.canceled && result.filePaths[0]) {
            return pickedFiles.remember(result.filePaths[0]);
        }
        return null;
    });
    (0, ipcTyped_1.handle)('file:read', (_event, handleId) => pickedFiles.read(handleId));
    (0, ipcTyped_1.handle)('save-file', async (event, defaultName) => {
        const result = await electron_1.dialog.showSaveDialog((0, window_1.requireWindow)(), {
            defaultPath: defaultName,
            filters: [{ name: 'Word Documents', extensions: ['docx'] }],
        });
        if (!result.canceled) {
            return result.filePath;
        }
        return null;
    });
}
//# sourceMappingURL=files.js.map