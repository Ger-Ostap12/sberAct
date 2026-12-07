// Журнал main-процесса: логи сервисов, события диагностики и отчёт об ошибке.
// Единственное место, где main знает, куда писать: остальные модули берут
// `diagnostics()` и `serviceLog()` отсюда.
import { app, BrowserWindow, clipboard, dialog } from 'electron';
import fs from 'fs';
import path from 'path';
import {
  createDiagnostics,
  isServiceOutput,
  redact,
  sanitize,
  reportedFailure as reportFailure,
} from '../diagnostics';
import { handle, send } from '../ipcTyped';
import { createServiceLog } from '../serviceLog';
import * as apiToken from '../apiToken';

/** Папка логов приложения (её же показывает «Открыть логи»). */
function папкаЛогов(): string {
  try {
    return app.getPath('logs');
  } catch (_) {
    return path.join(app.getPath('userData'), 'logs');
  }
}

// Логи сервисов — по одному на сервис, создаются при первом обращении.
interface ЛогСервиса {
  file: string;
  write: (data: Buffer | string, channel?: string) => void;
  flush: () => void;
  line: (text: string) => void;
}

const serviceLogs = new Map<string, ЛогСервиса>();

/** Лог сервиса в папке логов приложения (её же показывает «Открыть логи»). */
export function serviceLog(name: string): ЛогСервиса {
  if (!serviceLogs.has(name)) {
    const fileLog = createServiceLog(name, папкаЛогов());
    serviceLogs.set(name, {
      file: fileLog.file,
      write: (data: Buffer | string, channel?: string) => {
        diagnostics().ingest(name, data, channel);
        fileLog.write(redact(data));
      },
      flush: () => {
        diagnostics().flush(name, 'stdout');
        diagnostics().flush(name, 'stderr');
      },
      line: (text: string) => {
        diagnostics().record({ component: name, level: 'info', message: text });
        fileLog.line(redact(text));
      },
    });
  }
  return serviceLogs.get(name)!;
}

let diagnosticJournal: ReturnType<typeof createDiagnostics> | null = null;

export function diagnostics() {
  if (!diagnosticJournal) {
    diagnosticJournal = createDiagnostics(папкаЛогов(), (entry) => {
      for (const window of BrowserWindow.getAllWindows()) {
        send(window, 'diagnostic:event', entry);
      }
    });
  }
  return diagnosticJournal;
}

export function reportedFailure(error: unknown, fallback = 'Не удалось выполнить операцию.') {
  return reportFailure(error as Error & { code?: string }, fallback, diagnostics().record);
}

/** Консоль main-процесса и необработанные отказы пишутся в журнал: иначе
 *  причина сбоя видна только в терминале разработчика, а у юриста — нигде. */
export function installJournalHooks() {
  const уровниКонсоли: [keyof Console, string][] = [
    ['log', 'info'],
    ['warn', 'warning'],
    ['error', 'error'],
  ];
  for (const [method, level] of уровниКонсоли) {
    const консоль = console as unknown as Record<string, (...args: unknown[]) => void>;
    const original = консоль[method as string]!.bind(console);
    консоль[method as string] = (...args: unknown[]) => {
      original(...args);
      try {
        if (isServiceOutput(args[0])) return;
        diagnostics().record({
          component: 'electron',
          level,
          message: args
            .map((item) =>
              item instanceof Error
                ? item.stack
                : typeof item === 'string'
                  ? item
                  : JSON.stringify(item),
            )
            .join(' '),
        });
      } catch (_) {
        /* Журнал не мешает запуску. */
      }
    };
  }
  process.on('uncaughtExceptionMonitor', (error) => {
    diagnostics().record({
      component: 'electron',
      level: 'error',
      message: (error as Error).stack || String(error),
    });
  });
  process.on('unhandledRejection', (error) => {
    diagnostics().record({
      component: 'electron',
      level: 'error',
      message: (error as Error | null)?.stack || String(error),
    });
  });
}

function reportText(text: unknown) {
  if (typeof text !== 'string' || text.length > 8 * 1024 * 1024)
    throw Object.assign(new Error('Отчёт слишком большой.'), { code: 'REPORT_TOO_LARGE' });
  return JSON.stringify(sanitize(JSON.parse(text)), null, 2);
}

/** Обработчики отчёта об ошибке. Окно даёт родителя для диалога сохранения. */
export function registerDiagnosticsIpc(getWindow: () => BrowserWindow | null) {
  handle('diagnostics:record', (_event, entry) => {
    if (entry && typeof entry.message === 'string') diagnostics().record(entry);
  });
  // preload спрашивает токен один раз при первом запросе к бэкенду.
  handle('diagnostics:snapshot', async () => {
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
        for (const entry of backend.events || []) diagnostics().record(entry);
      }
    } catch (_) {
      backend = { unavailable: true };
    } finally {
      clearTimeout(timer);
    }
    return {
      ...diagnostics().snapshot(),
      appVersion: app.getVersion(),
      platform: process.platform,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      pythonVersion: backend?.pythonVersion,
      backendDiagnosticsAvailable: Array.isArray(backend?.events),
    };
  });
  handle('diagnostics:copy', (_event, text) => {
    try {
      clipboard.writeText(reportText(text));
      return { copied: true };
    } catch (error) {
      return { copied: false, ...reportedFailure(error, 'Не удалось скопировать отчёт.') };
    }
  });
  handle('diagnostics:save', async (_event, text) => {
    try {
      const report = reportText(text);
      const result = await dialog.showSaveDialog(getWindow()!, {
        title: 'Сохранить отчёт об ошибке',
        defaultPath: 'SberAct-diagnostics.json',
        filters: [{ name: 'Отчёт диагностики', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { saved: false };
      fs.writeFileSync(result.filePath, report, 'utf8');
      return { saved: true };
    } catch (error) {
      diagnostics().record({
        component: 'electron',
        level: 'error',
        message: (error as Error).stack || String(error),
      });
      return { saved: false, ...reportedFailure(error, 'Не удалось сохранить отчёт.') };
    }
  });
}
