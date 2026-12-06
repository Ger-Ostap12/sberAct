"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPickedFiles = createPickedFiles;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
// Рендер не получает путь к файлу: диалог отдаёт идентификатор, и прочитать
// можно только то, что юрист выбрал сам. Карта живёт до закрытия приложения.
const LIMIT = 50;
function createPickedFiles(options) {
    const limit = (options && options.limit) || LIMIT;
    const readFile = (options && options.readFile) || fs_1.default.promises.readFile;
    const entries = new Map();
    return {
        /** Запоминает выбранный путь и отдаёт то, что можно показать окну. */
        remember(filePath) {
            const id = crypto_1.default.randomUUID();
            if (entries.size >= limit)
                entries.delete(entries.keys().next().value);
            entries.set(id, filePath);
            return { id, name: path_1.default.basename(filePath) };
        },
        /** Байты файла по идентификатору; чужой или устаревший id — отказ. */
        async read(id) {
            const filePath = typeof id === 'string' ? entries.get(id) : undefined;
            if (!filePath) {
                throw new Error('Файл не выбран в приложении: выберите его заново через диалог.');
            }
            return readFile(filePath);
        },
        size() {
            return entries.size;
        },
    };
}
//# sourceMappingURL=pickedFiles.js.map