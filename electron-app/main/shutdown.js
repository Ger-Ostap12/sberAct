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
Object.defineProperty(exports, "__esModule", { value: true });
exports.installQuitCleanup = installQuitCleanup;
// Выход: конвертером владеет бэкенд, поэтому сначала просим его погасить
// сайдкар, и только потом гасим сам бэкенд. Просто убить процесс нельзя: на
// Windows kill() — это TerminateProcess, хук shutdown у uvicorn не отработает,
// и сайдкар осиротеет с ~3.5 ГБ.
const electron_1 = require("electron");
const apiToken = __importStar(require("../apiToken"));
const updater_1 = require("../updater");
const backendProcess_1 = require("./backendProcess");
const converter_1 = require("./converter");
let уборкаСделана = false;
function installQuitCleanup() {
    electron_1.app.on('before-quit', (event) => {
        if (уборкаСделана)
            return;
        event.preventDefault();
        const finish = () => {
            if (уборкаСделана)
                return; // таймер и ответ бэкенда гонятся — пускаем одного
            уборкаСделана = true;
            // Дерево бэкенда включает дочерний конвертер — гасим целиком, чтобы
            // python.exe не осиротел (иначе живёт и блокирует удаление программы).
            (0, backendProcess_1.stopPythonBackend)();
            converter_1.converterService.stop(); // на случай внешнего запуска через ManagedService
            (0, updater_1.shutdownUpdater)(); // закрываем локальный feed-сервер обновления
            electron_1.app.quit();
        };
        // Ждём недолго: выход не должен зависеть от отзывчивости бэкенда.
        const timer = setTimeout(finish, 3000);
        fetch('http://127.0.0.1:8000/converter/stop', { method: 'POST', headers: apiToken.headers() })
            .catch(() => undefined)
            .finally(() => {
            clearTimeout(timer);
            finish();
        });
    });
}
//# sourceMappingURL=shutdown.js.map