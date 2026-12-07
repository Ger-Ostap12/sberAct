"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ManagedService = void 0;
// Менеджер локального сервиса-процесса: запуск, ожидание готовности, гашение.
const child_process_1 = require("child_process");
const serviceLog_1 = require("../serviceLog");
const journal_1 = require("./journal");
const processTree_1 = require("./processTree");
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
        const log = (0, journal_1.serviceLog)(this.name);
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
            detached: processTree_1.SPAWN_DETACHED,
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
            (0, processTree_1.killTree)(this.process);
            this.process = null;
        }
    }
}
exports.ManagedService = ManagedService;
//# sourceMappingURL=managedService.js.map