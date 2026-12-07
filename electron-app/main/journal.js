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
exports.serviceLog = serviceLog;
exports.diagnostics = diagnostics;
exports.reportedFailure = reportedFailure;
exports.installJournalHooks = installJournalHooks;
exports.registerDiagnosticsIpc = registerDiagnosticsIpc;
// Журнал main-процесса: логи сервисов, события диагностики и отчёт об ошибке.
// Единственное место, где main знает, куда писать: остальные модули берут
// `diagnostics()` и `serviceLog()` отсюда.
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const diagnostics_1 = require("../diagnostics");
const ipcTyped_1 = require("../ipcTyped");
const serviceLog_1 = require("../serviceLog");
const apiToken = __importStar(require("../apiToken"));
/** Папка логов приложения (её же показывает «Открыть логи»). */
function папкаЛогов() {
    try {
        return electron_1.app.getPath('logs');
    }
    catch (_) {
        return path_1.default.join(electron_1.app.getPath('userData'), 'logs');
    }
}
const serviceLogs = new Map();
/** Лог сервиса в папке логов приложения (её же показывает «Открыть логи»). */
function serviceLog(name) {
    if (!serviceLogs.has(name)) {
        const fileLog = (0, serviceLog_1.createServiceLog)(name, папкаЛогов());
        serviceLogs.set(name, {
            file: fileLog.file,
            write: (data, channel) => {
                diagnostics().ingest(name, data, channel);
                fileLog.write((0, diagnostics_1.redact)(data));
            },
            flush: () => {
                diagnostics().flush(name, 'stdout');
                diagnostics().flush(name, 'stderr');
            },
            line: (text) => {
                diagnostics().record({ component: name, level: 'info', message: text });
                fileLog.line((0, diagnostics_1.redact)(text));
            },
        });
    }
    return serviceLogs.get(name);
}
let diagnosticJournal = null;
function diagnostics() {
    if (!diagnosticJournal) {
        diagnosticJournal = (0, diagnostics_1.createDiagnostics)(папкаЛогов(), (entry) => {
            for (const window of electron_1.BrowserWindow.getAllWindows()) {
                (0, ipcTyped_1.send)(window, 'diagnostic:event', entry);
            }
        });
    }
    return diagnosticJournal;
}
function reportedFailure(error, fallback = 'Не удалось выполнить операцию.') {
    return (0, diagnostics_1.reportedFailure)(error, fallback, diagnostics().record);
}
/** Консоль main-процесса и необработанные отказы пишутся в журнал: иначе
 *  причина сбоя видна только в терминале разработчика, а у юриста — нигде. */
function installJournalHooks() {
    const уровниКонсоли = [
        ['log', 'info'],
        ['warn', 'warning'],
        ['error', 'error'],
    ];
    for (const [method, level] of уровниКонсоли) {
        const консоль = console;
        const original = консоль[method].bind(console);
        консоль[method] = (...args) => {
            original(...args);
            try {
                if ((0, diagnostics_1.isServiceOutput)(args[0]))
                    return;
                diagnostics().record({
                    component: 'electron',
                    level,
                    message: args
                        .map((item) => item instanceof Error
                        ? item.stack
                        : typeof item === 'string'
                            ? item
                            : JSON.stringify(item))
                        .join(' '),
                });
            }
            catch (_) {
                /* Журнал не мешает запуску. */
            }
        };
    }
    process.on('uncaughtExceptionMonitor', (error) => {
        diagnostics().record({
            component: 'electron',
            level: 'error',
            message: error.stack || String(error),
        });
    });
    process.on('unhandledRejection', (error) => {
        diagnostics().record({
            component: 'electron',
            level: 'error',
            message: error?.stack || String(error),
        });
    });
}
function reportText(text) {
    if (typeof text !== 'string' || text.length > 8 * 1024 * 1024)
        throw Object.assign(new Error('Отчёт слишком большой.'), { code: 'REPORT_TOO_LARGE' });
    return JSON.stringify((0, diagnostics_1.sanitize)(JSON.parse(text)), null, 2);
}
/** Обработчики отчёта об ошибке. Окно даёт родителя для диалога сохранения. */
function registerDiagnosticsIpc(getWindow) {
    (0, ipcTyped_1.handle)('diagnostics:record', (_event, entry) => {
        if (entry && typeof entry.message === 'string')
            diagnostics().record(entry);
    });
    // preload спрашивает токен один раз при первом запросе к бэкенду.
    (0, ipcTyped_1.handle)('diagnostics:snapshot', async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2000);
        let backend;
        try {
            const response = await fetch('http://127.0.0.1:8000/diagnostics', {
                signal: controller.signal,
                headers: apiToken.headers(),
            });
            if (response.ok) {
                backend = await response.json();
                for (const entry of backend.events || [])
                    diagnostics().record(entry);
            }
        }
        catch (_) {
            backend = { unavailable: true };
        }
        finally {
            clearTimeout(timer);
        }
        return {
            ...diagnostics().snapshot(),
            appVersion: electron_1.app.getVersion(),
            platform: process.platform,
            electronVersion: process.versions.electron,
            nodeVersion: process.versions.node,
            pythonVersion: backend?.pythonVersion,
            backendDiagnosticsAvailable: Array.isArray(backend?.events),
        };
    });
    (0, ipcTyped_1.handle)('diagnostics:copy', (_event, text) => {
        try {
            electron_1.clipboard.writeText(reportText(text));
            return { copied: true };
        }
        catch (error) {
            return { copied: false, ...reportedFailure(error, 'Не удалось скопировать отчёт.') };
        }
    });
    (0, ipcTyped_1.handle)('diagnostics:save', async (_event, text) => {
        try {
            const report = reportText(text);
            const result = await electron_1.dialog.showSaveDialog(getWindow(), {
                title: 'Сохранить отчёт об ошибке',
                defaultPath: 'SberAct-diagnostics.json',
                filters: [{ name: 'Отчёт диагностики', extensions: ['json'] }],
            });
            if (result.canceled || !result.filePath)
                return { saved: false };
            fs_1.default.writeFileSync(result.filePath, report, 'utf8');
            return { saved: true };
        }
        catch (error) {
            diagnostics().record({
                component: 'electron',
                level: 'error',
                message: error.stack || String(error),
            });
            return { saved: false, ...reportedFailure(error, 'Не удалось сохранить отчёт.') };
        }
    });
}
//# sourceMappingURL=journal.js.map