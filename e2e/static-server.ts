// Отдаёт собранный фронт на :3000, чтобы окно Electron грузило РЕАЛЬНУЮ сборку.
//
// Почему не «продовый» режим: без упаковки ELECTRON_IS_DEV=0 включает ветки,
// рассчитанные на установленное приложение (восстановление конвертера в
// resources), и тест упирается в модальное окно вместо интерфейса.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export const PORT = 3000;

const ТИПЫ: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

export function startStaticServer(корень: string): Promise<{ stop: () => Promise<void> }> {
  const сервер = http.createServer((запрос, ответ) => {
    const относительный = decodeURIComponent((запрос.url || '/').split('?')[0]);
    const кандидат = path.join(корень, относительный === '/' ? 'index.html' : относительный);
    // Запрос за пределы build не обслуживаем: это тестовый сервер, но дыру в нём
    // копировать некуда.
    const полный = path.normalize(кандидат).startsWith(path.normalize(корень))
      ? кандидат
      : path.join(корень, 'index.html');
    const файл =
      fs.existsSync(полный) && fs.statSync(полный).isFile()
        ? полный
        : path.join(корень, 'index.html');
    ответ.writeHead(200, {
      'Content-Type': ТИПЫ[path.extname(файл)] || 'application/octet-stream',
    });
    fs.createReadStream(файл).pipe(ответ);
  });

  return new Promise((resolve) => {
    сервер.listen(PORT, '127.0.0.1', () =>
      resolve({
        stop: () => new Promise<void>((готово) => закрыть(сервер, готово)),
      }),
    );
  });
}

function закрыть(сервер: http.Server, готово: () => void) {
  сервер.closeAllConnections?.();
  сервер.close(() => готово());
}
