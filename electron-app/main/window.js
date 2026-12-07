"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMainWindow = void 0;
exports.requireWindow = requireWindow;
exports.registerDevToolsIpc = registerDevToolsIpc;
exports.installContentSecurityPolicy = installContentSecurityPolicy;
exports.createWindow = createWindow;
// Главное окно: политика безопасности, запрет навигации наружу, горячие
// клавиши и журналирование сбоев рендерера.
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const electron_is_dev_1 = __importDefault(require("electron-is-dev"));
const ipcTyped_1 = require("../ipcTyped");
const journal_1 = require("./journal");
const menu_1 = require("./menu");
let mainWindow = null;
/** Окно нужно диалогам сохранения: их родителем должно быть живое окно. */
const getMainWindow = () => mainWindow;
exports.getMainWindow = getMainWindow;
/** Диалоги сохранения вызываются и после перезагрузки окна: если ссылка
 *  устарела, берём первое живое окно, иначе диалог не показать. */
function requireWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        mainWindow = electron_1.BrowserWindow.getAllWindows()[0] ?? null;
    }
    if (!mainWindow)
        throw new Error('Main window не доступен для показа диалога');
    return mainWindow;
}
function toggleDevTools() {
    if (!mainWindow || mainWindow.isDestroyed())
        return;
    if (mainWindow.webContents.isDevToolsOpened()) {
        mainWindow.webContents.closeDevTools();
    }
    else {
        mainWindow.webContents.openDevTools();
    }
}
/** Переключение DevTools регистрируется ОДИН раз на уровне модуля: внутри
 *  createWindow оно падало с «Attempted to register a second handler», как
 *  только окно создавалось повторно (app.on('activate')). */
function registerDevToolsIpc() {
    (0, ipcTyped_1.handle)('toggle-devtools', () => {
        toggleDevTools();
        return {
            opened: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isDevToolsOpened()),
        };
    });
}
/**
 * CSP для окна. В проде источник один — собранный бандл; внешних адресов нет,
 * потому что в сеть ходит main, а не окно. `wasm-unsafe-eval` нужен pdf.js,
 * `unsafe-inline` в стилях — MUI, который вставляет стили тегом.
 */
function contentSecurityPolicy() {
    const common = [
        "default-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
    ];
    if (electron_is_dev_1.default) {
        // Сборка в разработке держит сокет пересборки и вычисляет модули через eval.
        return [
            ...common,
            "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
            "connect-src 'self' blob: data: ws://localhost:3000 http://localhost:3000",
        ].join('; ');
    }
    return [...common, "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self' blob: data:"].join('; ');
}
/** Внешние адреса приложение не открывает само: только системный браузер. */
function lockNavigation(window) {
    window.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url))
            electron_1.shell.openExternal(url).catch(() => undefined);
        return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
        const allowed = electron_is_dev_1.default ? url.startsWith('http://localhost:3000') : url.startsWith('file://');
        if (!allowed) {
            event.preventDefault();
            (0, journal_1.diagnostics)().record({
                component: 'interface',
                level: 'warning',
                code: 'NAVIGATION_BLOCKED',
                message: 'Переход окна наружу запрещён: ' + url,
            });
        }
    });
}
/** CSP ставим на ответы до загрузки окна: страница не должна успеть
 *  отрисоваться без политики. */
function installContentSecurityPolicy() {
    electron_1.session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        callback({
            responseHeaders: Object.assign({}, details.responseHeaders, {
                'Content-Security-Policy': [contentSecurityPolicy()],
            }),
        });
    });
}
function resolveIcon() {
    const iconPath = path_1.default.join(__dirname, 'assets/icon.png');
    if (fs_1.default.existsSync(iconPath)) {
        return iconPath;
    }
    return undefined;
}
function createWindow() {
    const preloadPath = electron_is_dev_1.default
        ? path_1.default.join(electron_1.app.getAppPath(), 'electron-app', 'preload.js')
        : path_1.default.join(__dirname, 'preload.js');
    console.log('Using preload:', preloadPath);
    mainWindow = new electron_1.BrowserWindow({
        width: 1400,
        height: 900,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            // Песочница рендерера несовместима с `--in-process-gpu` выше: с ней
            // процесс GPU падает (exit 0x80000003) и уносит рендерер, а без этого
            // ключа окно на этой машине не открывается вообще. Проверено пустым
            // preload и без ключей GPU — дело не в коде приложения. Поверхность, ради
            // которой нужна песочница, закрыта иначе: preload не читает файлы и не
            // ходит в сеть (§U блок 1). Пересмотреть на целевой Astra Linux.
            sandbox: false,
            preload: preloadPath,
            // Окно больше не ходит в сеть само: весь HTTP идёт каналом
            // `backend:request` в main, поэтому межисточниковых запросов нет.
            webSecurity: true,
        },
        icon: resolveIcon(),
        title: 'SberAct Document Generator',
    });
    lockNavigation(mainWindow);
    mainWindow.webContents.on('preload-error', (_event, _path, error) => {
        (0, journal_1.diagnostics)().record({
            component: 'preload',
            level: 'error',
            code: 'PRELOAD_FAILED',
            message: error.stack || String(error),
        });
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        (0, journal_1.diagnostics)().record({
            component: 'interface',
            level: 'error',
            code: 'RENDERER_STOPPED',
            message: 'Процесс интерфейса завершился: ' + details.reason + '; exit=' + details.exitCode,
        });
    });
    mainWindow.on('unresponsive', () => {
        (0, journal_1.diagnostics)().record({
            component: 'interface',
            level: 'error',
            code: 'WINDOW_UNRESPONSIVE',
            message: 'Окно приложения перестало отвечать.',
        });
    });
    if (electron_is_dev_1.default) {
        void mainWindow.loadURL('http://localhost:3000');
        // Не открываем DevTools автоматически, чтобы избежать спама сообщениями Autofill
    }
    else {
        void mainWindow.loadFile(path_1.default.join(__dirname, 'build/index.html'));
        // DevTools в проде — только по требованию (SBERACT_DEVTOOLS=1) или горячей клавишей.
        if (process.env.SBERACT_DEVTOOLS === '1') {
            mainWindow.webContents.openDevTools();
        }
    }
    // Горячие клавиши DevTools: F12, Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+D.
    // Все — на уровне ОКНА. Раньше Ctrl+Shift+D висел на globalShortcut: тот
    // перехватывает клавишу во всей системе (даже когда окно не в фокусе),
    // регистрировался по setTimeout и слетал на закрытии первого окна.
    // preventDefault на F12 подавляет акселератор меню — иначе переключение
    // сработало бы дважды и визуально ничего бы не произошло.
    mainWindow.webContents.on('before-input-event', (event, input) => {
        const key = (input.key || '').toLowerCase();
        // F12 и Ctrl+Shift+D переключают, Ctrl+Shift+I/J только открывают —
        // поведение сохранено ровно как было, менять его тут не место.
        if (input.key === 'F12' || input.code === 'F12') {
            event.preventDefault();
            toggleDevTools();
            return;
        }
        if (input.control && input.shift && key === 'd') {
            event.preventDefault();
            toggleDevTools();
            return;
        }
        if (input.control && input.shift && (key === 'i' || key === 'j')) {
            event.preventDefault();
            if (mainWindow && !mainWindow.webContents.isDevToolsOpened()) {
                mainWindow.webContents.openDevTools();
            }
        }
    });
    (0, menu_1.installAppMenu)(exports.getMainWindow, toggleDevTools);
    console.log('[main] DevTools: F12, Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+D, меню «Вид»');
}
//# sourceMappingURL=window.js.map