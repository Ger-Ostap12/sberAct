/* eslint-disable import/first -- ключи GPU ниже должны выполниться до загрузки
   остальных модулей; TypeScript сохраняет этот порядок в сборке. */
import { app } from 'electron';

// Отключаем аппаратное ускорение: на некоторых Windows-конфигурациях
// GPU-процесс падает ("GPU process isn't usable. Goodbye.") и окно не открывается.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('in-process-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');

// Linux: Chromium SUID-песочница требует setuid-root chrome-sandbox, а Ubuntu 24.04
// по умолчанию режет и unprivileged-namespace-песочницу. Из AppImage приложение
// без этого падает ещё до окна (FATAL: chrome-sandbox ... mode 4755). Для оффлайн-
// инструмента песочница рендерера некритична — отключаем на Linux, чтобы AppImage
// запускался обычным двойным кликом без флагов.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('no-sandbox');
}

import { registerConverterIpc } from './main/converter';
import { installJournalHooks, registerDiagnosticsIpc } from './main/journal';
import { registerBackendIpc } from './main/ipc/backend';
import { registerDocumentIpc } from './main/ipc/documents';
import { registerFileIpc } from './main/ipc/files';
import { installQuitCleanup } from './main/shutdown';
import { startApp } from './main/startup';
import { getMainWindow, registerDevToolsIpc } from './main/window';

installJournalHooks();

// Обработчики IPC регистрируются ОДИН раз на уровне модуля: внутри createWindow
// повторное создание окна (app.on('activate')) падало с «Attempted to register
// a second handler».
registerDiagnosticsIpc(getMainWindow);
registerDevToolsIpc();
registerConverterIpc();
registerBackendIpc();
registerFileIpc();
registerDocumentIpc();

installQuitCleanup();

void app.whenReady().then(startApp);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
