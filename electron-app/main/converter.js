"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.converterService = exports.converterDir = exports.CONVERTER_PORT = void 0;
exports.resolveConverterCommand = resolveConverterCommand;
exports.registerConverterIpc = registerConverterIpc;
// OCR-конвертер: где он лежит, чем запускается и как им управляет окно.
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const electron_is_dev_1 = __importDefault(require("electron-is-dev"));
const ipcTyped_1 = require("../ipcTyped");
const managedService_1 = require("./managedService");
// --- OCR-конвертер (sidecar): папка converter/ в корне проекта, свой venv ---
exports.CONVERTER_PORT = process.env.CONVERTER_PORT || '8008';
/** Папка конвертера. CONVERTER_DIR — на случай установки в ASCII-путь
 *  (tesseract и llama-cpp бывают нетерпимы к кириллице); в проде конвертер
 *  лежит в resources/converter. */
const converterDir = () => process.env.CONVERTER_DIR ||
    (electron_is_dev_1.default
        ? path_1.default.join(electron_1.app.getAppPath(), 'converter')
        : path_1.default.join(process.resourcesPath, 'converter'));
exports.converterDir = converterDir;
function resolveConverterCommand() {
    const isWindows = process.platform === 'win32';
    const converterDirectory = (0, exports.converterDir)();
    const pyRel = path_1.default.join(isWindows ? 'Scripts' : 'bin', isWindows ? 'python.exe' : 'python');
    const entry = path_1.default.join(converterDirectory, 'main.py');
    // Лаунчер поднимает конвертер на CONVERTER_PORT без правок его кода (порт у
    // upstream захардкожен на 8000). В dev — из исходников бэкенда; в проде
    // исходников нет, копия лаунчера лежит рядом с конвертером (кладётся при сборке).
    const launcher = electron_is_dev_1.default
        ? path_1.default.join(electron_1.app.getAppPath(), 'python-backend', 'app', 'run_converter.py')
        : path_1.default.join(converterDirectory, 'run_converter.py');
    let command;
    const extraEnv = {};
    if (electron_is_dev_1.default) {
        // install_offline.bat конвертера создаёт `.venv`; `venv` — фолбэк на ручную установку
        command = [
            path_1.default.join(converterDirectory, '.venv', pyRel),
            path_1.default.join(converterDirectory, 'venv', pyRel),
        ].find((p) => fs_1.default.existsSync(p));
    }
    else {
        // Прод: бандленный pyruntime (полноценный Python 3.12), зависимости
        // конвертера подключаем из .venv/site-packages через PYTHONPATH —
        // .venv сам по себе не самодостаточен (см. scripts/assemble-converter.ps1).
        const runtimePy = path_1.default.join(converterDirectory, 'pyruntime', isWindows ? 'python.exe' : path_1.default.join('bin', 'python'));
        command = fs_1.default.existsSync(runtimePy) ? runtimePy : undefined;
        const sitePkgs = [
            path_1.default.join(converterDirectory, '.venv', 'Lib', 'site-packages'),
            path_1.default.join(converterDirectory, '.venv', 'lib', 'python3.12', 'site-packages'),
        ].find((p) => fs_1.default.existsSync(p));
        if (sitePkgs)
            extraEnv.PYTHONPATH = sitePkgs;
    }
    if (!command || !fs_1.default.existsSync(entry)) {
        console.warn(`[converter] not installed at ${converterDirectory}`);
        return null;
    }
    return {
        command,
        args: [launcher],
        cwd: converterDirectory,
        env: {
            CONVERTER_PORT: exports.CONVERTER_PORT,
            CONVERTER_DIR: converterDirectory,
            SBERACT_DATA_DIR: electron_1.app.getPath('userData'),
            ...extraEnv,
        },
    };
}
exports.converterService = new managedService_1.ManagedService({
    name: 'converter',
    resolveCommand: resolveConverterCommand,
    healthUrl: `http://127.0.0.1:${exports.CONVERTER_PORT}/health`,
    // Холодный старт с LLM — с запасом
    startTimeoutMs: 180000,
});
/** Управление конвертером из окна (шаг конвертации). */
function registerConverterIpc() {
    // --- Управление процессом OCR-конвертера из рендера (convert-шаг) ---
    (0, ipcTyped_1.handle)('converter:start', async () => {
        try {
            return await exports.converterService.start();
        }
        catch (error) {
            console.error('[converter] start error:', error);
            return {
                ok: false,
                error: error instanceof Error ? error.message : 'Не удалось запустить конвертер',
            };
        }
    });
    (0, ipcTyped_1.handle)('converter:stop', () => {
        exports.converterService.stop();
        return { ok: true };
    });
    (0, ipcTyped_1.handle)('converter:status', async () => {
        return {
            running: exports.converterService.isRunning(),
            healthy: await exports.converterService.isHealthy(),
        };
    });
    // Единственный канал HTTP для окна: адрес и токен знает main, окно называет
}
//# sourceMappingURL=converter.js.map