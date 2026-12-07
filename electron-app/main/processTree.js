"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SPAWN_DETACHED = void 0;
exports.killTree = killTree;
// Гашение процессов сервисов вместе с их детьми.
const child_process_1 = require("child_process");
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
exports.SPAWN_DETACHED = process.platform !== 'win32';
// Переключение DevTools. Обработчик IPC регистрируется ОДИН раз на уровне
// модуля: внутри createWindow он падал с «Attempted to register a second
//# sourceMappingURL=processTree.js.map