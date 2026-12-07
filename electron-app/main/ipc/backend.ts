// Единственный канал HTTP для окна: адрес и токен знает main, окно называет
// ручку из белого списка (backendRoutes).
import * as apiToken from '../../apiToken';
import { createBackendHttp } from '../../backendHttp';
import { handle } from '../../ipcTyped';

export function registerBackendIpc() {
  const backendHttp = createBackendHttp({ tokenHeaders: () => apiToken.headers() });
  handle('backend:request', (_event, descriptor) => backendHttp.request(descriptor));
}
