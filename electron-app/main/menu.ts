// Меню «Вид»: консоль разработчика, перезагрузка, выход.
import { app, BrowserWindow, Menu } from 'electron';

export function installAppMenu(getWindow: () => BrowserWindow | null, toggleDevTools: () => void) {
  const template = [
    {
      label: 'Вид',
      submenu: [
        {
          label: 'Открыть консоль разработчика',
          accelerator: 'F12',
          click: () => {
            toggleDevTools();
          },
        },
        {
          label: 'Перезагрузить',
          accelerator: 'Ctrl+R',
          click: () => {
            const окно = getWindow();
            if (окно && !окно.isDestroyed()) окно.reload();
          },
        },
        { type: 'separator' },
        {
          label: 'Выход',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
          click: () => {
            app.quit();
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]);
  Menu.setApplicationMenu(menu);
}
