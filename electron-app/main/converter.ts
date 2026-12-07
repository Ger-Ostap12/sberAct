// OCR-конвертер: где он лежит, чем запускается и как им управляет окно.
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import isDev from 'electron-is-dev';
import { handle } from '../ipcTyped';
import { ManagedService } from './managedService';

// --- OCR-конвертер (sidecar): папка converter/ в корне проекта, свой venv ---
export const CONVERTER_PORT = process.env.CONVERTER_PORT || '8008';

/** Папка конвертера. CONVERTER_DIR — на случай установки в ASCII-путь
 *  (tesseract и llama-cpp бывают нетерпимы к кириллице); в проде конвертер
 *  лежит в resources/converter. */
export const converterDir = (): string =>
  process.env.CONVERTER_DIR ||
  (isDev
    ? path.join(app.getAppPath(), 'converter')
    : path.join(process.resourcesPath, 'converter'));

export function resolveConverterCommand() {
  const isWindows = process.platform === 'win32';
  const converterDirectory = converterDir();
  const pyRel = path.join(isWindows ? 'Scripts' : 'bin', isWindows ? 'python.exe' : 'python');
  const entry = path.join(converterDirectory, 'main.py');
  // Лаунчер поднимает конвертер на CONVERTER_PORT без правок его кода (порт у
  // upstream захардкожен на 8000). В dev — из исходников бэкенда; в проде
  // исходников нет, копия лаунчера лежит рядом с конвертером (кладётся при сборке).
  const launcher = isDev
    ? path.join(app.getAppPath(), 'python-backend', 'app', 'run_converter.py')
    : path.join(converterDirectory, 'run_converter.py');

  let command;
  const extraEnv = {};
  if (isDev) {
    // install_offline.bat конвертера создаёт `.venv`; `venv` — фолбэк на ручную установку
    command = [
      path.join(converterDirectory, '.venv', pyRel),
      path.join(converterDirectory, 'venv', pyRel),
    ].find((p) => fs.existsSync(p));
  } else {
    // Прод: бандленный pyruntime (полноценный Python 3.12), зависимости
    // конвертера подключаем из .venv/site-packages через PYTHONPATH —
    // .venv сам по себе не самодостаточен (см. scripts/assemble-converter.ps1).
    const runtimePy = path.join(
      converterDirectory,
      'pyruntime',
      isWindows ? 'python.exe' : path.join('bin', 'python'),
    );
    command = fs.existsSync(runtimePy) ? runtimePy : undefined;
    const sitePkgs = [
      path.join(converterDirectory, '.venv', 'Lib', 'site-packages'),
      path.join(converterDirectory, '.venv', 'lib', 'python3.12', 'site-packages'),
    ].find((p) => fs.existsSync(p));
    if (sitePkgs) (extraEnv as NodeJS.ProcessEnv).PYTHONPATH = sitePkgs;
  }

  if (!command || !fs.existsSync(entry)) {
    console.warn(`[converter] not installed at ${converterDirectory}`);
    return null;
  }
  return {
    command,
    args: [launcher],
    cwd: converterDirectory,
    env: {
      CONVERTER_PORT,
      CONVERTER_DIR: converterDirectory,
      SBERACT_DATA_DIR: app.getPath('userData'),
      ...extraEnv,
    },
  };
}

export const converterService = new ManagedService({
  name: 'converter',
  resolveCommand: resolveConverterCommand,
  healthUrl: `http://127.0.0.1:${CONVERTER_PORT}/health`,
  // Холодный старт с LLM — с запасом
  startTimeoutMs: 180000,
});

/** Управление конвертером из окна (шаг конвертации). */
export function registerConverterIpc() {
  // --- Управление процессом OCR-конвертера из рендера (convert-шаг) ---
  handle('converter:start', async () => {
    try {
      return await converterService.start();
    } catch (error) {
      console.error('[converter] start error:', error);
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Не удалось запустить конвертер',
      };
    }
  });

  handle('converter:stop', () => {
    converterService.stop();
    return { ok: true };
  });

  handle('converter:status', async () => {
    return {
      running: converterService.isRunning(),
      healthy: await converterService.isHealthy(),
    };
  });

  // Единственный канал HTTP для окна: адрес и токен знает main, окно называет
}
