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
exports.startApp = startApp;
// Запуск приложения: восстановление конвертера после обновления, подъём
// бэкенда, окно и офлайн-обновление с флешки.
const electron_1 = require("electron");
const path_1 = __importDefault(require("path"));
const electron_is_dev_1 = __importDefault(require("electron-is-dev"));
const converterUpdate = __importStar(require("../converter-update"));
const updater_1 = require("../updater");
const backendProcess_1 = require("./backendProcess");
const converter_1 = require("./converter");
const journal_1 = require("./journal");
const window_1 = require("./window");
/** Порт бэкенда: его же знает обновление и прогрев конвертера. */
const BACKEND_PORT = 8000;
async function startApp() {
    (0, window_1.installContentSecurityPolicy)();
    const updateConverterDir = (0, converter_1.converterDir)();
    let pendingConverter = null;
    if (!electron_is_dev_1.default && process.platform === 'win32') {
        try {
            await converterUpdate.transaction('Recover', updateConverterDir);
            pendingConverter = await converterUpdate.state(updateConverterDir);
        }
        catch (error) {
            electron_1.dialog.showErrorBox('Восстановление конвертера', error instanceof Error ? error.message : String(error));
            electron_1.app.quit();
            return;
        }
    }
    console.log(`[logs] ${path_1.default.dirname((0, journal_1.serviceLog)('backend').file)}`);
    void (0, backendProcess_1.startPythonBackend)();
    (0, window_1.createWindow)();
    if (pendingConverter && pendingConverter.phase === 'pending') {
        converterUpdate
            .finishPendingUpdate({
            converterDir: updateConverterDir,
            backendPort: BACKEND_PORT,
            currentVersion: electron_1.app.getVersion(),
        })
            .then((result) => {
            if (result.rolledBack)
                electron_1.dialog.showErrorBox('Обновление конвертера отменено', result.message + '\nВосстановлена предыдущая версия модуля конвертации.');
            if (result.failed)
                electron_1.dialog.showErrorBox('\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430 \u043a\u043e\u043d\u0432\u0435\u0440\u0442\u0435\u0440\u0430 \u043d\u0435 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0430', result.message +
                    '\n\u041f\u0440\u0435\u0434\u044b\u0434\u0443\u0449\u0435\u0439 \u0432\u0435\u0440\u0441\u0438\u0438 \u043a\u043e\u043d\u0432\u0435\u0440\u0442\u0435\u0440\u0430 \u043d\u0435 \u0431\u044b\u043b\u043e. \u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u0435 \u0438\u0441\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u043d\u044b\u0439 \u043a\u043e\u043c\u043f\u043b\u0435\u043a\u0442.');
        })
            .catch((error) => electron_1.dialog.showErrorBox('Проверка конвертера', String(error.message || error)));
    }
    else {
        void (0, backendProcess_1.warmConverterIfRoomy)();
    }
    // Офлайн-обновление с флешки: конвертер лежит рядом с бэкендом в resources.
    (0, updater_1.initUpdater)({
        getMainWindow: window_1.getMainWindow,
        converterDir: updateConverterDir,
        backendPort: BACKEND_PORT,
    });
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0)
            (0, window_1.createWindow)();
    });
}
//# sourceMappingURL=startup.js.map