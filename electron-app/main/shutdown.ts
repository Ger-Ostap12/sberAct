// Выход: конвертером владеет бэкенд, поэтому сначала просим его погасить
// сайдкар, и только потом гасим сам бэкенд. Просто убить процесс нельзя: на
// Windows kill() — это TerminateProcess, хук shutdown у uvicorn не отработает,
// и сайдкар осиротеет с ~3.5 ГБ.
import { app } from 'electron';
import * as apiToken from '../apiToken';
import { shutdownUpdater } from '../updater';
import { stopPythonBackend } from './backendProcess';
import { converterService } from './converter';

let уборкаСделана = false;

export function installQuitCleanup() {
  app.on('before-quit', (event) => {
    if (уборкаСделана) return;
    event.preventDefault();

    const finish = () => {
      if (уборкаСделана) return; // таймер и ответ бэкенда гонятся — пускаем одного
      уборкаСделана = true;
      // Дерево бэкенда включает дочерний конвертер — гасим целиком, чтобы
      // python.exe не осиротел (иначе живёт и блокирует удаление программы).
      stopPythonBackend();
      converterService.stop(); // на случай внешнего запуска через ManagedService
      shutdownUpdater(); // закрываем локальный feed-сервер обновления
      app.quit();
    };

    // Ждём недолго: выход не должен зависеть от отзывчивости бэкенда.
    const timer = setTimeout(finish, 3000);
    fetch('http://127.0.0.1:8000/converter/stop', { method: 'POST', headers: apiToken.headers() })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        finish();
      });
  });
}
