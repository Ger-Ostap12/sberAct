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
exports.initUpdater = initUpdater;
exports.shutdownUpdater = shutdownUpdater;
exports.planConverterSync = planConverterSync;
exports.startFeedServer = startFeedServer;
const electron_1 = require("electron");
const http_1 = __importDefault(require("http"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const semver_1 = __importDefault(require("semver"));
const update_package_1 = require("./update-package");
const converterUpdate = __importStar(require("./converter-update"));
const ipcTyped_1 = require("./ipcTyped");
// Имя папки-источника на флешке и файлов внутри неё.
const UPDATE_DIR_NAME = 'SberAct-Update';
const CONVERTER_MANIFEST = 'converter-manifest.json';
let deps = null;
let sourceDir = null; // выбранная/найденная папка SberAct-Update
let feedServer = null; // http.Server над sourceDir
let feedBaseUrl = null;
let feedRoot = null;
function send(channel, payload) {
    const win = deps?.getMainWindow?.();
    if (win && !win.isDestroyed())
        win.webContents.send(channel, payload);
}
// --- Локальный статический сервер над папкой обновления (с поддержкой Range) ---
function startFeedServer(rootDir) {
    return new Promise((resolve, reject) => {
        const root = path_1.default.resolve(rootDir);
        const server = http_1.default.createServer((req, res) => {
            try {
                const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
                const filePath = path_1.default.join(root, urlPath);
                // Защита от выхода за пределы корня (path traversal). Сравнение по
                // относительному пути, а не startsWith: при корне C:\upd префиксная
                // проверка пропускала C:\update\... — сосед по имени считался «внутри».
                const rel = path_1.default.relative(root, filePath);
                if (rel.startsWith('..') || path_1.default.isAbsolute(rel)) {
                    res.writeHead(403);
                    res.end();
                    return;
                }
                fs_1.default.stat(filePath, (err, st) => {
                    if (err || !st.isFile()) {
                        res.writeHead(404);
                        res.end();
                        return;
                    }
                    const range = req.headers.range;
                    let stream;
                    if (range) {
                        const m = /bytes=(\d*)-(\d*)/.exec(range);
                        let start = m && m[1] ? parseInt(m[1], 10) : 0;
                        let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
                        if (Number.isNaN(start))
                            start = 0;
                        if (Number.isNaN(end) || end >= st.size)
                            end = st.size - 1;
                        res.writeHead(206, {
                            'Content-Range': `bytes ${start}-${end}/${st.size}`,
                            'Accept-Ranges': 'bytes',
                            'Content-Length': end - start + 1,
                            'Content-Type': 'application/octet-stream',
                        });
                        stream = fs_1.default.createReadStream(filePath, { start, end });
                    }
                    else {
                        res.writeHead(200, {
                            'Content-Length': st.size,
                            'Accept-Ranges': 'bytes',
                            'Content-Type': 'application/octet-stream',
                        });
                        stream = fs_1.default.createReadStream(filePath);
                    }
                    // Источник обновления — СЪЁМНЫЙ носитель: чтение может оборваться на
                    // любом байте (флешку выдернули, износ). Неперехваченный 'error' на
                    // стриме — это uncaughtException, то есть падение main-процесса без
                    // окна и без сообщения. Ровно тот сценарий, ради которого фича есть.
                    stream.on('error', (streamErr) => {
                        console.error('[updater] сбой чтения', filePath, streamErr);
                        res.destroy();
                    });
                    // Клиент ушёл (отменил загрузку, закрылось окно) — иначе дескриптор
                    // остаётся открытым и носитель не даёт себя безопасно извлечь.
                    res.on('close', () => stream.destroy());
                    stream.pipe(res);
                });
            }
            catch (_e) {
                res.writeHead(500);
                res.end();
            }
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const адрес = server.address();
            const port = адрес && typeof адрес === 'object' ? адрес.port : 0;
            resolve({ server, port });
        });
    });
}
async function ensureFeed(dir) {
    // Пересоздаём сервер, если сменился источник.
    if (feedServer && feedRoot === dir)
        return;
    if (feedServer) {
        try {
            feedServer.closeAllConnections();
        }
        catch (_e) {
            /* Node < 18.2 */
        }
        try {
            feedServer.close();
        }
        catch (_e) {
            /* уже закрыт */
        }
        feedServer = null;
    }
    const { server, port } = await startFeedServer(dir);
    feedServer = server;
    feedRoot = dir;
    feedBaseUrl = `http://127.0.0.1:${port}/`;
    sourceDir = dir;
}
// --- Автопоиск папки обновления на съёмных дисках ---
function autoDetectSource() {
    if (process.platform === 'win32') {
        // Перебираем буквы дисков; берём первый, где есть SberAct-Update/latest.yml.
        for (let c = 'D'.charCodeAt(0); c <= 'Z'.charCodeAt(0); c++) {
            const dir = path_1.default.join(`${String.fromCharCode(c)}:\\`, UPDATE_DIR_NAME);
            if (fs_1.default.existsSync(path_1.default.join(dir, 'latest.yml')) ||
                fs_1.default.existsSync(path_1.default.join(dir, CONVERTER_MANIFEST))) {
                return dir;
            }
        }
        return null;
    }
    // Linux: типовые точки монтирования флешек.
    const mounts = ['/media', '/run/media', '/mnt'];
    for (const base of mounts) {
        if (!fs_1.default.existsSync(base))
            continue;
        const stack = [base];
        // Неглубокий обход: base/<user>/<label>/SberAct-Update
        for (let depth = 0; depth < 3 && stack.length; depth++) {
            const next = [];
            for (const d of stack) {
                let entries = [];
                try {
                    entries = fs_1.default.readdirSync(d, { withFileTypes: true });
                }
                catch (_e) {
                    continue;
                }
                for (const e of entries) {
                    if (!e.isDirectory())
                        continue;
                    const full = path_1.default.join(d, e.name);
                    if (e.name === UPDATE_DIR_NAME &&
                        (fs_1.default.existsSync(path_1.default.join(full, 'latest.yml')) ||
                            fs_1.default.existsSync(path_1.default.join(full, CONVERTER_MANIFEST)))) {
                        return full;
                    }
                    next.push(full);
                }
            }
            stack.length = 0;
            stack.push(...next);
        }
    }
    return null;
}
function planConverterSync(flashManifest, installedManifest, converterDir, statFile) {
    const stat = statFile ||
        ((p) => {
            try {
                return fs_1.default.statSync(p);
            }
            catch (_e) {
                return null;
            }
        });
    const installedByPath = new Map();
    if (installedManifest && Array.isArray(installedManifest.files)) {
        for (const f of installedManifest.files)
            installedByPath.set(f.path, f.sha256);
    }
    const toCopy = [];
    let bytes = 0;
    for (const f of flashManifest.files) {
        const known = installedByPath.get(f.path);
        if (known !== undefined && known !== f.sha256) {
            toCopy.push(f); // манифесты расходятся — файл точно изменился
            bytes += f.size || 0;
            continue;
        }
        const st = stat(path_1.default.join(converterDir, f.path));
        if (!st || (f.size != null && st.size !== f.size)) {
            toCopy.push(f);
            bytes += f.size || 0;
        }
    }
    // Файлы, исчезнувшие в новом манифесте — под удаление.
    const flashPaths = new Set(flashManifest.files.map((f) => f.path));
    const toDelete = [];
    for (const p of installedByPath.keys()) {
        if (!flashPaths.has(p))
            toDelete.push(p);
    }
    return { toCopy, toDelete, bytes };
}
function initUpdater(dependencies) {
    deps = dependencies;
    /** Обновление настраивается один раз при старте; без него ручки не работают. */
    const зависимости = () => {
        if (!deps)
            throw new Error('Обновление не настроено.');
        return deps;
    };
    let autoUpdater = null;
    let checked = null;
    let downloaded = false;
    let busy = false;
    function getAutoUpdater() {
        if (!electron_1.app.isPackaged)
            return null;
        if (!autoUpdater) {
            // Загружаем лениво: в dev пакет не нужен, а его импорт тянет сеть и кэш.
            const обновитель = require('electron-updater').autoUpdater;
            обновитель.autoDownload = false;
            обновитель.autoInstallOnAppQuit = false;
            обновитель.disableDifferentialDownload = true;
            обновитель.on('download-progress', (p) => send('update:progress', p));
            обновитель.on('error', (error) => send('update:error', String(error.message || error)));
            autoUpdater = обновитель;
        }
        return autoUpdater;
    }
    function invalidate() {
        checked = null;
        downloaded = false;
    }
    (0, ipcTyped_1.handle)('update:pick-source', async () => {
        if (busy)
            return { ok: false };
        const окно = зависимости().getMainWindow?.();
        const response = await electron_1.dialog.showOpenDialog(окно, {
            title: 'Выберите папку обновления (SberAct-Update) на флешке',
            properties: ['openDirectory'],
        });
        if (response.canceled || !response.filePaths.length)
            return { ok: false };
        sourceDir = response.filePaths[0] ?? null;
        invalidate();
        return { ok: true, path: sourceDir };
    });
    (0, ipcTyped_1.handle)('update:auto-detect', () => {
        if (busy)
            return { ok: false, path: null };
        const found = autoDetectSource();
        if (found) {
            sourceDir = found;
            invalidate();
        }
        return { ok: !!found, path: found || null };
    });
    async function verifyChecked() {
        if (!checked)
            throw new Error('Сначала проверьте комплект обновления.');
        const current = await (0, update_package_1.inspectPackage)(checked.package.root);
        if (current.identity !== checked.package.identity)
            throw new Error('Комплект изменился после проверки. Проверьте его заново.');
        return current;
    }
    (0, ipcTyped_1.handle)('update:check', async (_event, chosenPath) => {
        if (!electron_1.app.isPackaged)
            return { ok: false, error: 'Обновление доступно только в установленном приложении' };
        if (busy)
            return { ok: false, error: 'Дождитесь завершения текущей операции обновления.' };
        busy = true;
        invalidate();
        try {
            const pending = await converterUpdate.state(зависимости().converterDir);
            if (pending)
                throw new Error('Предыдущее обновление конвертера ещё проверяется. Дождитесь проверки или перезапустите приложение.');
            const dir = chosenPath || sourceDir || autoDetectSource();
            if (!dir || !fs_1.default.existsSync(dir))
                throw new Error('Папка обновления не найдена. Вставьте флешку или выберите папку вручную.');
            const pkg = await (0, update_package_1.inspectPackage)(dir);
            const версияКомплекта = pkg.version ?? '';
            if (semver_1.default.lt(версияКомплекта, electron_1.app.getVersion()))
                throw new Error('На носителе более старая версия приложения. Выберите актуальный комплект.');
            const appAvailable = semver_1.default.gt(версияКомплекта, electron_1.app.getVersion());
            const comparison = pkg.converter
                ? await (0, update_package_1.compareConverter)(зависимости().converterDir, pkg.converter.manifestData)
                : null;
            const converterAvailable = !!comparison && !comparison.matches;
            let manifestRecorded = false, warning = null;
            if (comparison && comparison.matches) {
                try {
                    (0, update_package_1.recordConverterManifest)(зависимости().converterDir, pkg.converter.manifestData, comparison);
                    manifestRecorded = true;
                }
                catch (error) {
                    console.error('[updater] record manifest', error);
                    warning =
                        '\u0424\u0430\u0439\u043b\u044b OCR \u0441\u043e\u0432\u043f\u0430\u0434\u0430\u044e\u0442, \u043d\u043e \u0441\u0432\u0435\u0434\u0435\u043d\u0438\u044f \u043e \u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0435 \u043d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0441\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c.';
                }
            }
            sourceDir = dir;
            if (appAvailable) {
                await ensureFeed(dir);
                const updater = getAutoUpdater();
                if (!updater || !feedBaseUrl)
                    throw new Error('Обновление доступно только в установленном приложении.');
                updater.setFeedURL({ provider: 'generic', url: feedBaseUrl });
                await updater.checkForUpdates();
            }
            const converterInstalled = fs_1.default.existsSync(path_1.default.join(зависимости().converterDir, 'main.py')) &&
                fs_1.default.existsSync(path_1.default.join(зависимости().converterDir, 'pyruntime', 'python.exe'));
            let installedVersion = null;
            try {
                installedVersion =
                    (0, update_package_1.readJson)(path_1.default.join(зависимости().converterDir, 'converter-manifest.json')).version ||
                        null;
            }
            catch (_) {
                /* манифеста нет или он битый: версия остаётся неизвестной */
            }
            checked = { package: pkg, appAvailable, converterAvailable };
            return {
                ok: true,
                source: dir,
                app: { available: appAvailable, version: pkg.version, currentVersion: electron_1.app.getVersion() },
                converter: {
                    available: converterAvailable,
                    installed: converterInstalled,
                    installedVersion,
                    status: !pkg.converter
                        ? 'not_in_package'
                        : converterAvailable
                            ? 'update_available'
                            : 'matches_package',
                    version: pkg.converter ? pkg.converter.version : null,
                    filesChanged: comparison ? comparison.changedFiles : 0,
                    filesMissing: comparison ? comparison.missingFiles : 0,
                    filesDeleted: comparison ? comparison.extraFiles : 0,
                    bytes: comparison ? comparison.changedBytes + comparison.missingBytes : 0,
                    removedBytes: comparison ? comparison.extraBytes : 0,
                    replacementFiles: pkg.converter ? pkg.converter.manifestData.files.length : 0,
                    replacementBytes: pkg.converter ? pkg.converter.unpackedBytes : 0,
                    manifestRecorded,
                    warning,
                },
            };
        }
        catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        finally {
            busy = false;
        }
    });
    (0, ipcTyped_1.handle)('update:download', async () => {
        if (busy)
            return { ok: false, error: 'Дождитесь завершения текущей операции обновления.' };
        busy = true;
        try {
            if (!checked || !checked.appAvailable)
                throw new Error('Нет проверенного обновления приложения.');
            await verifyChecked();
            const загрузчик = getAutoUpdater();
            if (!загрузчик)
                throw new Error('Обновление доступно только в установленном приложении.');
            await загрузчик.downloadUpdate();
            downloaded = true;
            return { ok: true };
        }
        catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        finally {
            busy = false;
        }
    });
    (0, ipcTyped_1.handle)('update:apply', async (_event, options) => {
        if (busy)
            return { ok: false, error: 'Дождитесь завершения текущей операции обновления.' };
        busy = true;
        try {
            const pkg = await verifyChecked();
            const проверенное = checked;
            if (!проверенное)
                throw new Error('Сначала проверьте комплект обновления.');
            const настройки = options;
            if (проверенное.appAvailable && (!downloaded || !настройки || !настройки.appDownloaded)) {
                throw new Error('Сначала загрузите проверенный установщик приложения.');
            }
            if (!проверенное.appAvailable && !проверенное.converterAvailable)
                throw new Error('Нет обновления для установки.');
            if (проверенное.converterAvailable) {
                send('update:converter-progress', { done: 0, total: 3 });
                const prepareOutput = await converterUpdate.transaction('Prepare', зависимости().converterDir, {
                    zip: path_1.default.join(pkg.root, pkg.converter.archive),
                    manifest: path_1.default.join(pkg.root, pkg.converter.manifest),
                });
                const prepared = JSON.parse(prepareOutput.trim().split(/\r?\n/).pop() ?? '{}');
                send('update:converter-progress', { done: 1, total: 3 });
                if (prepared.prepared) {
                    await converterUpdate.stopConverter(зависимости().backendPort);
                    await converterUpdate.transaction('Activate', зависимости().converterDir);
                }
                send('update:converter-progress', { done: 3, total: 3 });
            }
            if (проверенное.appAvailable) {
                const updater = getAutoUpdater();
                if (!updater)
                    throw new Error('Обновление доступно только в установленном приложении.');
                setImmediate(() => updater.quitAndInstall(false, true));
            }
            else {
                setImmediate(() => {
                    electron_1.app.relaunch();
                    electron_1.app.quit();
                });
            }
            return { ok: true, restarting: true };
        }
        catch (error) {
            try {
                const pending = await converterUpdate.state(зависимости().converterDir);
                if (pending && ['prepared', 'preparing'].includes(pending.phase ?? '')) {
                    await converterUpdate.transaction('Recover', зависимости().converterDir);
                }
            }
            catch (recoveryError) {
                console.error('[updater] recovery', recoveryError);
            }
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        finally {
            busy = false;
        }
    });
}
function shutdownUpdater() {
    if (feedServer) {
        try {
            feedServer.closeAllConnections();
        }
        catch (_) {
            /* Older Node. */
        }
        feedServer.close();
        feedServer = null;
        feedRoot = null;
    }
}
//# sourceMappingURL=updater.js.map