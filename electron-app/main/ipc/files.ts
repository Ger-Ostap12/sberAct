// Файлы, выбранные системным диалогом: путь остаётся в main, окно получает
// только идентификатор.
import { dialog } from 'electron';
import { handle } from '../../ipcTyped';
import { createPickedFiles } from '../../pickedFiles';
import { requireWindow } from '../window';

export function registerFileIpc() {
  const pickedFiles = createPickedFiles();

  // IPC handlers
  handle('select-file', async () => {
    const result = await dialog.showOpenDialog(requireWindow(), {
      properties: ['openFile'],
      filters: [
        { name: 'Заявления (Word и PDF)', extensions: ['docx', 'pdf'] },
        { name: 'Word Documents', extensions: ['docx'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });

    if (!result.canceled && result.filePaths[0]) {
      return pickedFiles.remember(result.filePaths[0]);
    }
    return null;
  });

  handle('file:read', (_event, handleId) => pickedFiles.read(handleId));

  handle('save-file', async (event, defaultName) => {
    const result = await dialog.showSaveDialog(requireWindow(), {
      defaultPath: defaultName,
      filters: [{ name: 'Word Documents', extensions: ['docx'] }],
    });

    if (!result.canceled) {
      return result.filePath;
    }
    return null;
  });
}
