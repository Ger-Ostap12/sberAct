// Процесс бэкенда: чем запускается, как пишет в журнал и как гасится. В dev
// бэкенд внешний (WSL), в проде — собранный PyInstaller-бинарник.
import { app } from 'electron';
import { spawn } from 'child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import isDev from 'electron-is-dev';
import * as apiToken from '../apiToken';
import { captureUtf8Output } from '../serviceLog';
import { CONVERTER_PORT } from './converter';
import { serviceLog } from './journal';
import { killTree, SPAWN_DETACHED } from './processTree';

let pythonProcess: ChildProcess | null = null;

// машине пользователя не нужен). В dev — интерпретатор venv + main.py из исходников.
function resolveBackendCommand() {
  const isWindows = process.platform === 'win32';
  if (isDev) {
    const pythonDir = isWindows ? 'Scripts' : 'bin';
    const pythonExe = isWindows ? 'python.exe' : 'python';
    const venvPath = path.join(__dirname, '../python-backend/venv', pythonDir, pythonExe);
    const command = fs.existsSync(venvPath) ? venvPath : isWindows ? 'python' : 'python3';
    const appRoot = app.getAppPath();
    return {
      command,
      args: [path.join(appRoot, 'python-backend', 'app', 'main.py')],
      cwd: path.join(appRoot, 'python-backend', 'app'),
      env: { PYTHONPATH: path.join(__dirname, '../python-backend') },
    };
  }
  // extraResources кладёт onedir-сборку бэкенда в resources/backend/
  const binName = isWindows ? 'SberAct.exe' : 'SberAct';
  const backendBin = path.join(process.resourcesPath, 'backend', binName);
  return { command: backendBin, args: [], cwd: path.dirname(backendBin), env: {} };
}

export async function startPythonBackend() {
  try {
    // В режиме разработки всегда используем внешний backend (WSL)
    if (isDev) {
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
    } catch (_) {
      // Недоступен — запускаем локально
    }
    apiToken.issue();
    const backend = resolveBackendCommand();

    console.log(`Starting Python backend with: ${backend.command} ${backend.args.join(' ')}`);

    // app.getPath('home') как последний рубеж: если HOME и USERPROFILE обе
    // пусты, path.join(undefined, …) бросает TypeError — ДО spawn. Бросок
    // съедался внешним catch, окно открывалось, каждый запрос падал, и в
    // интерфейсе не было ни намёка на причину.
    const homeDir = process.env.HOME || process.env.USERPROFILE || app.getPath('home');
    const pathSep = process.platform === 'win32' ? ';' : ':';

    pythonProcess = spawn(backend.command, backend.args, {
      cwd: backend.cwd,
      detached: SPAWN_DETACHED,
      env: {
        ...process.env,
        ...backend.env,
        PYTHONIOENCODING: 'utf-8:backslashreplace',
        PYTHONUTF8: '1',
        // Записываемые данные (generated/, temp/) — вне папки установки, переживают обновление
        SBERACT_DATA_DIR: app.getPath('userData'),
        // Бэкенд владеет конвертером: в проде его дефолтный путь (от __file__) неверен
        // во frozen — явно указываем resources/converter (куда его кладёт установщик).
        ...(isDev
          ? {}
          : { CONVERTER_DIR: path.join(process.resourcesPath, 'converter'), CONVERTER_PORT }),
        PATH: (process.env.PATH || '') + pathSep + path.join(homeDir, '.local/bin'),
      },
    });

    const log = serviceLog('backend');
    log.line(`starting: ${backend.command} ${(backend.args || []).join(' ')} (cwd ${backend.cwd})`);

    if (pythonProcess.stdout)
      captureUtf8Output(pythonProcess.stdout, (data) => {
        log.write(data, 'stdout');
        console.log(`Python stdout: ${data}`);
      });

    if (pythonProcess.stderr)
      captureUtf8Output(pythonProcess.stderr, (data) => {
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
  } catch (error) {
    try {
      serviceLog('backend').line(
        `не удалось запустить: ${error instanceof Error ? error.message : String(error)}`,
      );
    } catch (_) {
      /* лог недоступен — остаётся консоль */
    }
    console.error('Unexpected error in startPythonBackend:', error);
  }
}

/** Бэкенд владеет конвертером: его дерево гасим одним вызовом, иначе
 *  python.exe конвертера осиротеет и заблокирует удаление программы. */
export function stopPythonBackend() {
  killTree(pythonProcess);
  pythonProcess = null;
}

const WARM_CONVERTER_MIN_RAM_GB = 12;

export async function warmConverterIfRoomy() {
  const ramGb = os.totalmem() / 1024 ** 3;
  if (ramGb < WARM_CONVERTER_MIN_RAM_GB) {
    console.log(`Конвертер не греем заранее: ОЗУ ${ramGb.toFixed(1)} ГБ`);
    return;
  }
  // Ждём сам backend: он поднимается секунды, а на слабой машине и дольше.
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const res = await fetch('http://127.0.0.1:8000/health');
      if (res.ok) break;
    } catch (_) {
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
  } catch (e) {
    console.log(
      'Прогрев конвертера не удался, поднимется по требованию:',
      e instanceof Error ? e.message : e,
    );
  }
}
