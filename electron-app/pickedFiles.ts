import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// Рендер не получает путь к файлу: диалог отдаёт идентификатор, и прочитать
// можно только то, что юрист выбрал сам. Карта живёт до закрытия приложения.
const LIMIT = 50;

interface Настройки {
  limit?: number;
  readFile?: (filePath: string) => Promise<Buffer>;
}

function createPickedFiles(options?: Настройки) {
  const limit = (options && options.limit) || LIMIT;
  const readFile = (options && options.readFile) || fs.promises.readFile;
  const entries = new Map();

  return {
    /** Запоминает выбранный путь и отдаёт то, что можно показать окну. */
    remember(filePath: string): { id: string; name: string } {
      const id = crypto.randomUUID();
      if (entries.size >= limit) entries.delete(entries.keys().next().value);
      entries.set(id, filePath);
      return { id, name: path.basename(filePath) };
    },

    /** Байты файла по идентификатору; чужой или устаревший id — отказ. */
    async read(id: unknown): Promise<Buffer> {
      const filePath = typeof id === 'string' ? entries.get(id) : undefined;
      if (!filePath) {
        throw new Error('Файл не выбран в приложении: выберите его заново через диалог.');
      }
      return readFile(filePath);
    },

    size() {
      return entries.size;
    },
  };
}

export { createPickedFiles };
