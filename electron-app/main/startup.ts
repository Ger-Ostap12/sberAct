// Запуск приложения: восстановление конвертера после обновления, подъём
// бэкенда, окно и офлайн-обновление с флешки.
import { app, BrowserWindow, dialog } from 'electron';
import path from 'path';
import isDev from 'electron-is-dev';
import * as converterUpdate from '../converter-update';
import { initUpdater } from '../updater';
import { startPythonBackend, warmConverterIfRoomy } from './backendProcess';
import { converterDir } from './converter';
import { serviceLog } from './journal';
import { createWindow, getMainWindow, installContentSecurityPolicy } from './window';

/** Порт бэкенда: его же знает обновление и прогрев конвертера. */
const BACKEND_PORT = 8000;

export async function startApp() {
  installContentSecurityPolicy();

  const updateConverterDir = converterDir();
  let pendingConverter = null;
  if (!isDev && process.platform === 'win32') {
    try {
      await converterUpdate.transaction('Recover', updateConverterDir);
      pendingConverter = await converterUpdate.state(updateConverterDir);
    } catch (error) {
      dialog.showErrorBox(
        'Восстановление конвертера',
        error instanceof Error ? error.message : String(error),
      );
      app.quit();
      return;
    }
  }
  console.log(`[logs] ${path.dirname(serviceLog('backend').file)}`);
  void startPythonBackend();
  createWindow();
  if (pendingConverter && pendingConverter.phase === 'pending') {
    converterUpdate
      .finishPendingUpdate({
        converterDir: updateConverterDir,
        backendPort: BACKEND_PORT,
        currentVersion: app.getVersion(),
      })
      .then((result) => {
        if (result.rolledBack)
          dialog.showErrorBox(
            'Обновление конвертера отменено',
            result.message + '\nВосстановлена предыдущая версия модуля конвертации.',
          );
        if (result.failed)
          dialog.showErrorBox(
            '\u0423\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430 \u043a\u043e\u043d\u0432\u0435\u0440\u0442\u0435\u0440\u0430 \u043d\u0435 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0430',
            result.message +
              '\n\u041f\u0440\u0435\u0434\u044b\u0434\u0443\u0449\u0435\u0439 \u0432\u0435\u0440\u0441\u0438\u0438 \u043a\u043e\u043d\u0432\u0435\u0440\u0442\u0435\u0440\u0430 \u043d\u0435 \u0431\u044b\u043b\u043e. \u0423\u0441\u0442\u0430\u043d\u043e\u0432\u0438\u0442\u0435 \u0438\u0441\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u043d\u044b\u0439 \u043a\u043e\u043c\u043f\u043b\u0435\u043a\u0442.',
          );
      })
      .catch((error) => dialog.showErrorBox('Проверка конвертера', String(error.message || error)));
  } else {
    void warmConverterIfRoomy();
  }

  // Офлайн-обновление с флешки: конвертер лежит рядом с бэкендом в resources.
  initUpdater({
    getMainWindow,
    converterDir: updateConverterDir,
    backendPort: BACKEND_PORT,
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
