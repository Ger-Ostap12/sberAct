"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.installAppMenu = installAppMenu;
// Меню «Вид»: консоль разработчика, перезагрузка, выход.
const electron_1 = require("electron");
function installAppMenu(getWindow, toggleDevTools) {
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
                        if (окно && !окно.isDestroyed())
                            окно.reload();
                    },
                },
                { type: 'separator' },
                {
                    label: 'Выход',
                    accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
                    click: () => {
                        electron_1.app.quit();
                    },
                },
            ],
        },
    ];
    const menu = electron_1.Menu.buildFromTemplate(template);
    electron_1.Menu.setApplicationMenu(menu);
}
//# sourceMappingURL=menu.js.map