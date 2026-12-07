// Менеджер локального сервиса-процесса: запуск, ожидание готовности, гашение.
import { spawn } from 'child_process';
import type { ChildProcess } from 'node:child_process';
import { captureUtf8Output } from '../serviceLog';
import { serviceLog } from './journal';
import { killTree, SPAWN_DETACHED } from './processTree';

// ---------------------------------------------------------------------------
// Менеджер локального сервиса-процесса (используется для OCR-конвертера).
// Конвертер тяжёлый (torch + LLM), поэтому живёт отдельным процессом и
// запускается ТОЛЬКО на время convert-шага: spawn при выборе PDF, kill после
// «Далее» — так память возвращается ОС целиком (см. docs/converter_integration_plan.md).
// ---------------------------------------------------------------------------
export interface КомандаЗапуска {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface НастройкиСервиса {
  name: string;
  resolveCommand: () => КомандаЗапуска | null;
  healthUrl: string;
  startTimeoutMs?: number;
  healthIntervalMs?: number;
}

export class ManagedService {
  readonly name: string;
  readonly resolveCommand: () => КомандаЗапуска | null;
  readonly healthUrl: string;
  readonly startTimeoutMs: number;
  readonly healthIntervalMs: number;
  process: ChildProcess | null;
  /** Сервис уже был запущен снаружи — не наш процесс, не убиваем. */
  external: boolean;
  /** Промис текущего запуска: защита от параллельных start. */
  starting: Promise<{ ok: boolean; external?: boolean; error?: string }> | null;

  constructor({
    name,
    resolveCommand,
    healthUrl,
    startTimeoutMs = 60000,
    healthIntervalMs = 1000,
  }: НастройкиСервиса) {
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
    } catch (_) {
      return false;
    }
  }

  isRunning() {
    return this.external || (this.process !== null && this.process.exitCode === null);
  }

  async start() {
    if (this.starting) return this.starting;
    this.starting = this._start();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async _start() {
    // Уже отвечает (наш процесс или внешний запуск для отладки) — не спавним второй
    if (await this.isHealthy()) {
      if (!this.process) this.external = true;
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
    this.process = spawn(cmd.command, cmd.args || [], {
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
      captureUtf8Output(this.process.stdout, (d) => {
        log.write(d, 'stdout');
        console.log(`[${this.name}] ${d}`);
      });
    if (this.process.stderr)
      captureUtf8Output(this.process.stderr, (d) => {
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
    log.line(
      `НЕ ПОДНЯЛСЯ за ${Math.round(this.startTimeoutMs / 1000)} с, ${this.healthUrl} молчит`,
    );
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
