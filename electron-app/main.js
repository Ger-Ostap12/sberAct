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
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/* eslint-disable import/first -- ключи GPU ниже должны выполниться до загрузки
   остальных модулей; TypeScript сохраняет этот порядок в сборке. */
const electron_1 = require("electron");
// Отключаем аппаратное ускорение: на некоторых Windows-конфигурациях
// GPU-процесс падает ("GPU process isn't usable. Goodbye.") и окно не открывается.
electron_1.app.disableHardwareAcceleration();
electron_1.app.commandLine.appendSwitch('disable-gpu');
electron_1.app.commandLine.appendSwitch('disable-software-rasterizer');
electron_1.app.commandLine.appendSwitch('in-process-gpu');
electron_1.app.commandLine.appendSwitch('disable-gpu-compositing');
const path_1 = __importDefault(require("path"));
const child_process_1 = require("child_process");
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const electron_is_dev_1 = __importDefault(require("electron-is-dev"));
const updater_1 = require("./updater");
const converterUpdate = __importStar(require("./converter-update"));
const apiToken = __importStar(require("./apiToken"));
const pickedFiles_1 = require("./pickedFiles");
const ipcTyped_1 = require("./ipcTyped");
const backendHttp_1 = require("./backendHttp");
const serviceLog_1 = require("./serviceLog");
const diagnostics_1 = require("./diagnostics");
const serviceLogs = new Map();
/** Лог сервиса в папке логов приложения (её же показывает «Открыть логи»). */
function serviceLog(name) {
    if (!serviceLogs.has(name)) {
        let dir;
        try {
            dir = electron_1.app.getPath('logs');
        }
        catch (_) {
            dir = path_1.default.join(electron_1.app.getPath('userData'), 'logs');
        }
        const fileLog = (0, serviceLog_1.createServiceLog)(name, dir);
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
// Linux: Chromium SUID-песочница требует setuid-root chrome-sandbox, а Ubuntu 24.04
// по умолчанию режет и unprivileged-namespace-песочницу. Из AppImage приложение
// без этого падает ещё до окна (FATAL: chrome-sandbox ... mode 4755). Для оффлайн-
// инструмента песочница рендерера некритична — отключаем на Linux, чтобы AppImage
// запускался обычным двойным кликом без флагов.
if (process.platform === 'linux') {
    electron_1.app.commandLine.appendSwitch('no-sandbox');
}
let mainWindow;
let pythonProcess;
let diagnosticJournal;
function diagnostics() {
    if (!diagnosticJournal) {
        let dir;
        try {
            dir = electron_1.app.getPath('logs');
        }
        catch (_) {
            dir = path_1.default.join(electron_1.app.getPath('userData'), 'logs');
        }
        diagnosticJournal = (0, diagnostics_1.createDiagnostics)(dir, (entry) => {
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
            if (/^Python (stdout|stderr):|^\\[(backend|converter)\\]/.test(String(args[0])))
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
function reportText(text) {
    if (typeof text !== 'string' || text.length > 8 * 1024 * 1024)
        throw Object.assign(new Error('Отчёт слишком большой.'), { code: 'REPORT_TOO_LARGE' });
    return JSON.stringify((0, diagnostics_1.sanitize)(JSON.parse(text)), null, 2);
}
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
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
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
// Убиваем процесс ВМЕСТЕ С ДЕРЕВОМ детей. Backend (SberAct.exe) сам спавнит
// конвертер (python.exe ~6 ГБ) дочерним процессом. На Windows proc.kill() —
// это TerminateProcess ТОЛЬКО родителя: конвертер осиротеет, продолжит держать
// файлы resources\converter (из-за чего uninstall не может их снести) и память.
// taskkill /T гасит всё дерево; на *nix шлём сигнал группе процессов.
//
// ВАЖНО: сигнал группе работает ТОЛЬКО если ребёнок запущен своей группой —
// см. SPAWN_DETACHED ниже. Без него ребёнок сидит в группе Electron, kill(-pid)
// даёт ESRCH, и всё сваливается в одиночный proc.kill() — то есть ровно в то
// поведение, ради обхода которого функция и написана. На Astra Linux (целевая
// платформа) это означало осиротевший конвертер.
function killTree(proc) {
    if (!proc || proc.killed || proc.pid == null)
        return;
    if (process.platform === 'win32') {
        try {
            (0, child_process_1.spawn)('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
        }
        catch {
            try {
                proc.kill();
            }
            catch {
                /* уже мёртв */
            }
        }
    }
    else {
        try {
            process.kill(-proc.pid, 'SIGTERM');
        }
        catch {
            try {
                proc.kill();
            }
            catch {
                /* уже мёртв */
            }
        }
    }
}
// Общие опции spawn для наших сервисов: на *nix ребёнок получает СВОЮ группу
// процессов, чтобы killTree мог погасить его вместе с внуками. На Windows
// detached открыл бы отдельное консольное окно поверх интерфейса юриста —
// там дерево гасит taskkill /T, отдельная группа не нужна.
const SPAWN_DETACHED = process.platform !== 'win32';
// Переключение DevTools. Обработчик IPC регистрируется ОДИН раз на уровне
// модуля: внутри createWindow он падал с «Attempted to register a second
// handler», как только окно создавалось повторно (app.on('activate')).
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
(0, ipcTyped_1.handle)('toggle-devtools', () => {
    toggleDevTools();
    return {
        opened: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isDevToolsOpened()),
    };
});
class ManagedService {
    name;
    resolveCommand;
    healthUrl;
    startTimeoutMs;
    healthIntervalMs;
    process;
    /** Сервис уже был запущен снаружи — не наш процесс, не убиваем. */
    external;
    /** Промис текущего запуска: защита от параллельных start. */
    starting;
    constructor({ name, resolveCommand, healthUrl, startTimeoutMs = 60000, healthIntervalMs = 1000, }) {
        this.name = name;
        this.resolveCommand = resolveCommand;
        this.healthUrl = healthUrl;
        this.startTimeoutMs = startTimeoutMs;
        this.healthIntervalMs = healthIntervalMs;
        this.process = null;
        this.external = false;
        this.starting = null;
    }
    async isHealthy() {
        try {
            const res = await fetch(this.healthUrl, { method: 'GET' });
            return res.ok;
        }
        catch (_) {
            return false;
        }
    }
    isRunning() {
        return this.external || (this.process !== null && this.process.exitCode === null);
    }
    async start() {
        if (this.starting)
            return this.starting;
        this.starting = this._start();
        try {
            return await this.starting;
        }
        finally {
            this.starting = null;
        }
    }
    async _start() {
        // Уже отвечает (наш процесс или внешний запуск для отладки) — не спавним второй
        if (await this.isHealthy()) {
            if (!this.process)
                this.external = true;
            console.log(`[${this.name}] already healthy at ${this.healthUrl}`);
            return { ok: true, external: this.external };
        }
        const cmd = this.resolveCommand();
        if (!cmd) {
            return {
                ok: false,
                error: `${this.name}: не найдена команда запуска (сервис не установлен?)`,
            };
        }
        const log = serviceLog(this.name);
        console.log(`[${this.name}] starting: ${cmd.command} ${(cmd.args || []).join(' ')}`);
        log.line(`starting: ${cmd.command} ${(cmd.args || []).join(' ')} (cwd ${cmd.cwd})`);
        this.external = false;
        this.process = (0, child_process_1.spawn)(cmd.command, cmd.args || [], {
            cwd: cmd.cwd,
            env: {
                ...process.env,
                ...(cmd.env || {}),
                PYTHONIOENCODING: 'utf-8:backslashreplace',
                PYTHONUTF8: '1',
            },
            detached: SPAWN_DETACHED,
        });
        if (this.process.stdout)
            (0, serviceLog_1.captureUtf8Output)(this.process.stdout, (d) => {
                log.write(d, 'stdout');
                console.log(`[${this.name}] ${d}`);
            });
        if (this.process.stderr)
            (0, serviceLog_1.captureUtf8Output)(this.process.stderr, (d) => {
                log.write(d, 'stderr');
                console.error(`[${this.name}] ${d}`);
            });
        this.process.on('error', (e) => {
            log.line(`spawn error: ${e && e.message ? e.message : e}`);
            console.error(`[${this.name}] spawn error:`, e);
        });
        this.process.on('close', (code) => {
            log.flush();
            log.line(`exited with code ${code}`);
            console.log(`[${this.name}] exited with code ${code}`);
            this.process = null;
        });
        // Ждём готовности health-циклом: холодный старт конвертера (загрузка LLM)
        // занимает десятки секунд — без ожидания фронт получал бы connection refused.
        const deadline = Date.now() + this.startTimeoutMs;
        while (Date.now() < deadline) {
            if (this.process === null) {
                return { ok: false, error: `${this.name}: процесс завершился до готовности` };
            }
            if (await this.isHealthy()) {
                log.line('healthy');
                console.log(`[${this.name}] healthy`);
                return { ok: true, external: false };
            }
            await new Promise((r) => setTimeout(r, this.healthIntervalMs));
        }
        // Именно этот случай и не удавалось разобрать на машине пользователя.
        log.line(`НЕ ПОДНЯЛСЯ за ${Math.round(this.startTimeoutMs / 1000)} с, ${this.healthUrl} молчит`);
        this.stop();
        return {
            ok: false,
            error: `${this.name}: не поднялся за ${Math.round(this.startTimeoutMs / 1000)} с`,
        };
    }
    stop() {
        // Внешний (не наш) процесс не трогаем — мы его не запускали
        if (this.process) {
            console.log(`[${this.name}] stopping`);
            killTree(this.process);
            this.process = null;
        }
    }
}
// --- OCR-конвертер (sidecar): папка converter/ в корне проекта, свой venv ---
const CONVERTER_PORT = process.env.CONVERTER_PORT || '8008';
function resolveConverterCommand() {
    const isWindows = process.platform === 'win32';
    // CONVERTER_DIR — на случай, если конвертер пришлось поставить в ASCII-путь
    // (tesseract/llama-cpp бывают нетерпимы к кириллице в путях).
    // В проде конвертер лежит в resources/converter (extraResources).
    const converterDir = process.env.CONVERTER_DIR ||
        (electron_is_dev_1.default
            ? path_1.default.join(electron_1.app.getAppPath(), 'converter')
            : path_1.default.join(process.resourcesPath, 'converter'));
    const pyRel = path_1.default.join(isWindows ? 'Scripts' : 'bin', isWindows ? 'python.exe' : 'python');
    const entry = path_1.default.join(converterDir, 'main.py');
    // Лаунчер поднимает конвертер на CONVERTER_PORT без правок его кода (порт у
    // upstream захардкожен на 8000). В dev — из исходников бэкенда; в проде
    // исходников нет, копия лаунчера лежит рядом с конвертером (кладётся при сборке).
    const launcher = electron_is_dev_1.default
        ? path_1.default.join(electron_1.app.getAppPath(), 'python-backend', 'app', 'run_converter.py')
        : path_1.default.join(converterDir, 'run_converter.py');
    let command;
    const extraEnv = {};
    if (electron_is_dev_1.default) {
        // install_offline.bat конвертера создаёт `.venv`; `venv` — фолбэк на ручную установку
        command = [
            path_1.default.join(converterDir, '.venv', pyRel),
            path_1.default.join(converterDir, 'venv', pyRel),
        ].find((p) => fs_1.default.existsSync(p));
    }
    else {
        // Прод: бандленный pyruntime (полноценный Python 3.12), зависимости
        // конвертера подключаем из .venv/site-packages через PYTHONPATH —
        // .venv сам по себе не самодостаточен (см. scripts/assemble-converter.ps1).
        const runtimePy = path_1.default.join(converterDir, 'pyruntime', isWindows ? 'python.exe' : path_1.default.join('bin', 'python'));
        command = fs_1.default.existsSync(runtimePy) ? runtimePy : undefined;
        const sitePkgs = [
            path_1.default.join(converterDir, '.venv', 'Lib', 'site-packages'),
            path_1.default.join(converterDir, '.venv', 'lib', 'python3.12', 'site-packages'),
        ].find((p) => fs_1.default.existsSync(p));
        if (sitePkgs)
            extraEnv.PYTHONPATH = sitePkgs;
    }
    if (!command || !fs_1.default.existsSync(entry)) {
        console.warn(`[converter] not installed at ${converterDir}`);
        return null;
    }
    return {
        command,
        args: [launcher],
        cwd: converterDir,
        env: {
            CONVERTER_PORT,
            CONVERTER_DIR: converterDir,
            SBERACT_DATA_DIR: electron_1.app.getPath('userData'),
            ...extraEnv,
        },
    };
}
const converterService = new ManagedService({
    name: 'converter',
    resolveCommand: resolveConverterCommand,
    healthUrl: `http://127.0.0.1:${CONVERTER_PORT}/health`,
    // Холодный старт с LLM — с запасом
    startTimeoutMs: 180000,
});
// Команда запуска бэкенда. В проде — собранный PyInstaller-бинарник (Python на
// машине пользователя не нужен). В dev — интерпретатор venv + main.py из исходников.
function resolveBackendCommand() {
    const isWindows = process.platform === 'win32';
    if (electron_is_dev_1.default) {
        const pythonDir = isWindows ? 'Scripts' : 'bin';
        const pythonExe = isWindows ? 'python.exe' : 'python';
        const venvPath = path_1.default.join(__dirname, '../python-backend/venv', pythonDir, pythonExe);
        const command = fs_1.default.existsSync(venvPath) ? venvPath : isWindows ? 'python' : 'python3';
        const appRoot = electron_1.app.getAppPath();
        return {
            command,
            args: [path_1.default.join(appRoot, 'python-backend', 'app', 'main.py')],
            cwd: path_1.default.join(appRoot, 'python-backend', 'app'),
            env: { PYTHONPATH: path_1.default.join(__dirname, '../python-backend') },
        };
    }
    // extraResources кладёт onedir-сборку бэкенда в resources/backend/
    const binName = isWindows ? 'SberAct.exe' : 'SberAct';
    const backendBin = path_1.default.join(process.resourcesPath, 'backend', binName);
    return { command: backendBin, args: [], cwd: path_1.default.dirname(backendBin), env: {} };
}
function resolveIcon() {
    const iconPath = path_1.default.join(__dirname, 'assets/icon.png');
    if (fs_1.default.existsSync(iconPath)) {
        return iconPath;
    }
    return undefined;
}
async function startPythonBackend() {
    try {
        // В режиме разработки всегда используем внешний backend (WSL)
        if (electron_is_dev_1.default) {
            console.log('Dev mode: using external backend; skipping Python spawn');
            return;
        }
        // Если USE_EXTERNAL_BACKEND=1, не запускаем локальный процесс
        if (process.env.USE_EXTERNAL_BACKEND === '1') {
            console.log('Skipping Python backend start: USE_EXTERNAL_BACKEND=1');
            return;
        }
        // Проверяем, не запущен ли уже backend (например, в WSL)
        const healthUrl = 'http://127.0.0.1:8000/health';
        try {
            const res = await fetch(healthUrl, { method: 'GET' });
            if (res.ok) {
                // Чужой процесс нашего токена не знает — работаем без него.
                apiToken.clear();
                console.log('Detected running backend at 127.0.0.1:8000, skipping spawn');
                return;
            }
        }
        catch (_) {
            // Недоступен — запускаем локально
        }
        apiToken.issue();
        const backend = resolveBackendCommand();
        console.log(`Starting Python backend with: ${backend.command} ${backend.args.join(' ')}`);
        // app.getPath('home') как последний рубеж: если HOME и USERPROFILE обе
        // пусты, path.join(undefined, …) бросает TypeError — ДО spawn. Бросок
        // съедался внешним catch, окно открывалось, каждый запрос падал, и в
        // интерфейсе не было ни намёка на причину.
        const homeDir = process.env.HOME || process.env.USERPROFILE || electron_1.app.getPath('home');
        const pathSep = process.platform === 'win32' ? ';' : ':';
        pythonProcess = (0, child_process_1.spawn)(backend.command, backend.args, {
            cwd: backend.cwd,
            detached: SPAWN_DETACHED,
            env: {
                ...process.env,
                ...backend.env,
                PYTHONIOENCODING: 'utf-8:backslashreplace',
                PYTHONUTF8: '1',
                // Записываемые данные (generated/, temp/) — вне папки установки, переживают обновление
                SBERACT_DATA_DIR: electron_1.app.getPath('userData'),
                // Бэкенд владеет конвертером: в проде его дефолтный путь (от __file__) неверен
                // во frozen — явно указываем resources/converter (куда его кладёт установщик).
                ...(electron_is_dev_1.default
                    ? {}
                    : { CONVERTER_DIR: path_1.default.join(process.resourcesPath, 'converter'), CONVERTER_PORT }),
                PATH: (process.env.PATH || '') + pathSep + path_1.default.join(homeDir, '.local/bin'),
            },
        });
        const log = serviceLog('backend');
        log.line(`starting: ${backend.command} ${(backend.args || []).join(' ')} (cwd ${backend.cwd})`);
        if (pythonProcess.stdout)
            (0, serviceLog_1.captureUtf8Output)(pythonProcess.stdout, (data) => {
                log.write(data, 'stdout');
                console.log(`Python stdout: ${data}`);
            });
        if (pythonProcess.stderr)
            (0, serviceLog_1.captureUtf8Output)(pythonProcess.stderr, (data) => {
                log.write(data, 'stderr');
                console.error(`Python stderr: ${data}`);
            });
        pythonProcess.on('error', (error) => {
            log.line(`spawn error: ${error && error.message ? error.message : error}`);
            console.error('Failed to start Python backend:', error);
        });
        pythonProcess.on('close', (code) => {
            log.flush();
            log.line(`exited with code ${code}`);
            console.log(`Python backend exited with code ${code}`);
        });
    }
    catch (error) {
        try {
            serviceLog('backend').line(`не удалось запустить: ${error instanceof Error ? error.message : String(error)}`);
        }
        catch (_) {
            /* лог недоступен — остаётся консоль */
        }
        console.error('Unexpected error in startPythonBackend:', error);
    }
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
            diagnostics().record({
                component: 'interface',
                level: 'warning',
                code: 'NAVIGATION_BLOCKED',
                message: 'Переход окна наружу запрещён: ' + url,
            });
        }
    });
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
        diagnostics().record({
            component: 'preload',
            level: 'error',
            code: 'PRELOAD_FAILED',
            message: error.stack || String(error),
        });
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        diagnostics().record({
            component: 'interface',
            level: 'error',
            code: 'RENDERER_STOPPED',
            message: 'Процесс интерфейса завершился: ' + details.reason + '; exit=' + details.exitCode,
        });
    });
    mainWindow.on('unresponsive', () => {
        diagnostics().record({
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
    const template = [
        {
            label: 'Вид',
            submenu: [
                {
                    label: 'Открыть консоль разработчика',
                    accelerator: 'F12',
                    click: () => {
                        toggleDevTools();
                    },
                },
                {
                    label: 'Перезагрузить',
                    accelerator: 'Ctrl+R',
                    click: () => {
                        if (mainWindow && !mainWindow.isDestroyed()) {
                            mainWindow.reload();
                        }
                    },
                },
                { type: 'separator' },
                {
                    label: 'Выход',
                    accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
                    click: () => {
                        electron_1.app.quit();
                    },
                },
            ],
        },
    ];
    const menu = electron_1.Menu.buildFromTemplate(template);
    electron_1.Menu.setApplicationMenu(menu);
    console.log('[main] DevTools: F12, Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+D, меню «Вид»');
}
// Конвертер весит ~3.5 ГБ, поэтому заранее греем его только там, где память
// не в обрез. На 8 ГБ он поднимется по входу в раздел конвертации, как раньше.
const WARM_CONVERTER_MIN_RAM_GB = 12;
async function warmConverterIfRoomy() {
    const ramGb = os_1.default.totalmem() / 1024 ** 3;
    if (ramGb < WARM_CONVERTER_MIN_RAM_GB) {
        console.log(`Конвертер не греем заранее: ОЗУ ${ramGb.toFixed(1)} ГБ`);
        return;
    }
    // Ждём сам backend: он поднимается секунды, а на слабой машине и дольше.
    for (let attempt = 0; attempt < 60; attempt++) {
        try {
            const res = await fetch('http://127.0.0.1:8000/health');
            if (res.ok)
                break;
        }
        catch (_) {
            /* ещё не поднялся */
        }
        await new Promise((r) => setTimeout(r, 2000));
    }
    try {
        await fetch('http://127.0.0.1:8000/converter/start', {
            method: 'POST',
            headers: apiToken.headers(),
        });
        console.log('Конвертер прогрет заранее');
    }
    catch (e) {
        console.log('Прогрев конвертера не удался, поднимется по требованию:', e instanceof Error ? e.message : e);
    }
}
void electron_1.app.whenReady().then(async () => {
    // CSP ставим на ответы до загрузки окна: страница не должна успеть
    // отрисоваться без политики.
    electron_1.session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        callback({
            responseHeaders: Object.assign({}, details.responseHeaders, {
                'Content-Security-Policy': [contentSecurityPolicy()],
            }),
        });
    });
    const updateConverterDir = process.env.CONVERTER_DIR ||
        (electron_is_dev_1.default
            ? path_1.default.join(electron_1.app.getAppPath(), 'converter')
            : path_1.default.join(process.resourcesPath, 'converter'));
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
    console.log(`[logs] ${path_1.default.dirname(serviceLog('backend').file)}`);
    void startPythonBackend();
    createWindow();
    if (pendingConverter && pendingConverter.phase === 'pending') {
        converterUpdate
            .finishPendingUpdate({
            converterDir: updateConverterDir,
            backendPort: 8000,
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
        void warmConverterIfRoomy();
    }
    // Офлайн-обновление с флешки: конвертер лежит рядом с backend'ом в resources.
    (0, updater_1.initUpdater)({
        getMainWindow: () => mainWindow,
        converterDir: updateConverterDir,
        backendPort: 8000,
    });
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        electron_1.app.quit();
    }
});
// Конвертером владеет backend (единый жизненный цикл на десктоп и браузер, см.
// services/electronApi.ts). Поэтому просто убить pythonProcess нельзя: на Windows
// kill() — это TerminateProcess, хук shutdown у uvicorn не отработает, и sidecar
// осиротеет с ~3.5 ГБ. Сначала просим backend погасить его, потом гасим backend.
let _quitCleanupDone = false;
electron_1.app.on('before-quit', (event) => {
    if (_quitCleanupDone)
        return;
    event.preventDefault();
    const finish = () => {
        if (_quitCleanupDone)
            return; // таймер и ответ backend'а гонятся — пускаем одного
        _quitCleanupDone = true;
        // Дерево backend'а включает дочерний конвертер — гасим одним taskkill /T,
        // чтобы python.exe не осиротел (иначе живёт и блокирует uninstall).
        killTree(pythonProcess);
        converterService.stop(); // на случай внешнего/легаси-запуска через ManagedService
        (0, updater_1.shutdownUpdater)(); // закрываем локальный feed-сервер обновления
        electron_1.app.quit();
    };
    // Ждём недолго: выход не должен зависеть от отзывчивости backend'а.
    const timer = setTimeout(finish, 3000);
    fetch('http://127.0.0.1:8000/converter/stop', { method: 'POST', headers: apiToken.headers() })
        .catch(() => undefined)
        .finally(() => {
        clearTimeout(timer);
        finish();
    });
});
// --- Управление процессом OCR-конвертера из рендера (convert-шаг) ---
(0, ipcTyped_1.handle)('converter:start', async () => {
    try {
        return await converterService.start();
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
    converterService.stop();
    return { ok: true };
});
(0, ipcTyped_1.handle)('converter:status', async () => {
    return {
        running: converterService.isRunning(),
        healthy: await converterService.isHealthy(),
    };
});
// Единственный канал HTTP для окна: адрес и токен знает main, окно называет
// ручку из белого списка (backendRoutes.js).
const backendHttp = (0, backendHttp_1.createBackendHttp)({ tokenHeaders: () => apiToken.headers() });
(0, ipcTyped_1.handle)('backend:request', (_event, descriptor) => backendHttp.request(descriptor));
// Файлы, выбранные системным диалогом: путь остаётся здесь.
const pickedFiles = (0, pickedFiles_1.createPickedFiles)();
// IPC handlers
(0, ipcTyped_1.handle)('select-file', async () => {
    const result = await electron_1.dialog.showOpenDialog(mainWindow, {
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
    const result = await electron_1.dialog.showSaveDialog(mainWindow, {
        defaultPath: defaultName,
        filters: [{ name: 'Word Documents', extensions: ['docx'] }],
    });
    if (!result.canceled) {
        return result.filePath;
    }
    return null;
});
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
        // Показываем диалог сохранения
        if (!mainWindow) {
            console.error('[main] download-document: mainWindow is null!');
            const windows = electron_1.BrowserWindow.getAllWindows();
            if (windows.length > 0) {
                mainWindow = windows[0] ?? null;
                console.log('[main] download-document: Using first available window');
            }
            else {
                throw new Error('Main window не доступен для показа диалога');
            }
        }
        const окно = mainWindow;
        if (!окно)
            throw new Error('Main window не доступен для показа диалога');
        console.log('[main] download-document: Showing save dialog...');
        // Убеждаемся, что окно видимо и в фокусе
        if (окно.isMinimized()) {
            окно.restore();
        }
        окно.focus();
        // Принудительно показываем окно поверх всех окон
        окно.setAlwaysOnTop(true);
        окно.show();
        console.log('[main] download-document: Calling dialog.showSaveDialog...');
        // Используем асинхронный вызов диалога
        // Имя акта считает бэкенд (подпись шаблона) и кладёт в заголовок.
        const suggestedName = fileNameFromDisposition(response.headers.get('content-disposition'), `Судебный_акт_${documentId}.docx`);
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
            title: 'Сохранить документ',
            defaultPath: suggestedName,
            filters: [
                { name: 'Word Documents', extensions: ['docx'] },
                { name: 'All Files', extensions: ['*'] },
            ],
            properties: ['showOverwriteConfirmation'],
        });
        // Убираем alwaysOnTop после показа диалога
        окно.setAlwaysOnTop(false);
        console.log('[main] download-document: Dialog result:', result);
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
        return reportedFailure(error, 'Не удалось сохранить документ.');
    }
});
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
        // ВСЕГДА показываем диалог сохранения
        if (!mainWindow) {
            console.error('[main] download-all-documents: mainWindow is null!');
            // Пытаемся получить активное окно
            const windows = electron_1.BrowserWindow.getAllWindows();
            if (windows.length > 0) {
                mainWindow = windows[0] ?? null;
                console.log('[main] download-all-documents: Using first available window');
            }
            else {
                throw new Error('Main window не доступен для показа диалога');
            }
        }
        console.log('[main] ========== SHOWING SAVE DIALOG ==========');
        console.log('[main] download-all-documents: Showing save dialog...');
        console.log('[main] download-all-documents: mainWindow exists:', !!mainWindow);
        console.log('[main] download-all-documents: mainWindow.isDestroyed():', mainWindow ? mainWindow.isDestroyed() : 'N/A');
        // КРИТИЧЕСКИ ВАЖНО: Убеждаемся, что окно видимо перед показом диалога
        if (mainWindow) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            mainWindow.show();
            mainWindow.focus();
            mainWindow.setAlwaysOnTop(true);
            console.log('[main] Window prepared for dialog');
        }
        console.log('[main] download-all-documents: Calling dialog.showSaveDialog...');
        // Используем асинхронный вызов диалога
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
            title: 'Сохранить документы',
            defaultPath: suggestedName,
            filters: [
                { name: 'ZIP Archives', extensions: ['zip'] },
                { name: 'All Files', extensions: ['*'] },
            ],
            properties: ['showOverwriteConfirmation'],
        });
        // Убираем alwaysOnTop после показа диалога
        mainWindow?.setAlwaysOnTop(false);
        console.log('[main] ========== DIALOG RESULT ==========');
        console.log('[main] download-all-documents: Dialog result:', JSON.stringify(result, null, 2));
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
        return reportedFailure(error, 'Не удалось сохранить архив.');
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
        return reportedFailure(error, 'Не удалось получить папки сохранения.');
    }
});
//# sourceMappingURL=main.js.map