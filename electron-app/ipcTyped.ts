import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type { EventChannel, IpcEvents, IpcInvoke, InvokeChannel } from './src/shared/ipc';

/**
 * Обёртки над IPC по контракту `src/shared/ipc.d.ts`. Нужны ровно для одного:
 * канал, которого нет в контракте, не компилируется ни в main, ни в окне.
 */
export function handle<K extends InvokeChannel>(
  channel: K,
  listener: (
    event: IpcMainInvokeEvent,
    ...args: IpcInvoke[K]['args']
  ) => IpcInvoke[K]['result'] | Promise<IpcInvoke[K]['result']>,
): void {
  ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]);
}

/** Уведомление в окно. Окно могло закрыться — тогда отправлять некуда. */
export function send<K extends EventChannel>(
  window: BrowserWindow | null | undefined,
  channel: K,
  payload: IpcEvents[K],
): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(channel, payload);
}
