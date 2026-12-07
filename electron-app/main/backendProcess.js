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
exports.startPythonBackend = startPythonBackend;
exports.stopPythonBackend = stopPythonBackend;
exports.warmConverterIfRoomy = warmConverterIfRoomy;
// Процесс бэкенда: чем запускается, как пишет в журнал и как гасится. В dev
// бэкенд внешний (WSL), в проде — собранный PyInstaller-бинарник.
const electron_1 = require("electron");
const child_process_1 = require("child_process");
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const electron_is_dev_1 = __importDefault(require("electron-is-dev"));
const apiToken = __importStar(require("../apiToken"));
const serviceLog_1 = require("../serviceLog");
const converter_1 = require("./converter");
const journal_1 = require("./journal");
const processTree_1 = require("./processTree");
let pythonProcess = null;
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
            detached: processTree_1.SPAWN_DETACHED,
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
                    : { CONVERTER_DIR: path_1.default.join(process.resourcesPath, 'converter'), CONVERTER_PORT: converter_1.CONVERTER_PORT }),
                PATH: (process.env.PATH || '') + pathSep + path_1.default.join(homeDir, '.local/bin'),
            },
        });
        const log = (0, journal_1.serviceLog)('backend');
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
            (0, journal_1.serviceLog)('backend').line(`не удалось запустить: ${error instanceof Error ? error.message : String(error)}`);
        }
        catch (_) {
            /* лог недоступен — остаётся консоль */
        }
        console.error('Unexpected error in startPythonBackend:', error);
    }
}
/** Бэкенд владеет конвертером: его дерево гасим одним вызовом, иначе
 *  python.exe конвертера осиротеет и заблокирует удаление программы. */
function stopPythonBackend() {
    (0, processTree_1.killTree)(pythonProcess);
    pythonProcess = null;
}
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
//# sourceMappingURL=backendProcess.js.map