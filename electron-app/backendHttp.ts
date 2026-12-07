import { resolveRoute } from './backendRoutes';
import type { BackendAnswer, BackendBody, BackendRequest } from './src/shared/ipc';

// Один адрес бэкенда вместо перебора трёх: процесс поднимает main, и он же
// знает порт. Перебор нужен был рендеру, который не знал, где бэкенд.
const DEFAULT_BASE = 'http://127.0.0.1:8000';

/** Повторяем только то, от чего второй вызов не создаёт вторую работу. */
const IDEMPOTENT_POSTS = new Set(['/converter/start', '/converter/stop', '/llm/warmup']);

function isRetriable(method: string, path: string, idempotent?: boolean | undefined): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'DELETE') return true;
  return IDEMPOTENT_POSTS.has(path) || idempotent === true;
}

/** Тело запроса из описания, пришедшего от окна. Ничего другого не принимаем. */
function buildBody(body?: BackendBody | undefined): {
  body?: string | FormData;
  headers?: Record<string, string>;
} {
  if (!body || body.kind === 'none') return {};
  if (body.kind === 'json') {
    return {
      body: typeof body.value === 'string' ? body.value : JSON.stringify(body.value),
      headers: { 'Content-Type': 'application/json' },
    };
  }
  if (body.kind === 'form' || body.kind === 'multipart') {
    const form = new FormData();
    for (const [name, value] of body.fields || []) {
      form.append(String(name), String(value));
    }
    for (const file of body.files || []) {
      // Копия в свой буфер: Blob принимает только представление над
      // ArrayBuffer, а байты из IPC типизованы как ArrayBufferLike.
      const bytes = new Uint8Array(file.bytes as ArrayBufferLike & Uint8Array);
      form.append(
        String(file.field),
        new Blob([bytes.buffer], { type: file.type || 'application/octet-stream' }),
        String(file.name || 'file'),
      );
    }
    return { body: form };
  }
  throw new Error(`Неизвестный вид тела запроса: ${body.kind}`);
}

interface Настройки {
  base?: string;
  tokenHeaders?: () => Record<string, string>;
  fetch?: typeof fetch;
}

function createBackendHttp(options?: Настройки) {
  const base = (options && options.base) || process.env.SBERACT_BACKEND_URL || DEFAULT_BASE;
  const tokenHeaders = (options && options.tokenHeaders) || (() => ({}));
  const doFetch = (options && options.fetch) || fetch;

  return {
    /**
     * Запрос к бэкенду по описанию из окна. Возвращает ответ как есть
     * (статус и байты): разбор отказа остаётся на стороне окна, где уже
     * написан разбор структурного `detail`.
     */
    async request(descriptor: BackendRequest): Promise<BackendAnswer> {
      const route = resolveRoute(
        descriptor && descriptor.method,
        descriptor && descriptor.path,
        descriptor && descriptor.query,
      );
      if (!route) {
        throw new Error(
          `Запрос не разрешён: ${descriptor && descriptor.method} ${descriptor && descriptor.path}`,
        );
      }
      const { body, headers } = buildBody(descriptor.body);
      const init: RequestInit = {
        method: route.method,
        headers: Object.assign({}, headers || {}, tokenHeaders()),
      };
      if (body !== undefined) init.body = body;

      const attempts = isRetriable(route.method, descriptor.path, descriptor.idempotent) ? 2 : 1;
      let lastError: unknown;
      for (let attempt = 0; attempt < attempts; attempt++) {
        let response: Response;
        try {
          response = await doFetch(`${base}${route.path}`, init);
        } catch (error) {
          lastError = error; // сетевой отказ: повтор только для безопасных
          continue;
        }
        const buffer = await response.arrayBuffer();
        // Имя файла окно читает из Content-Disposition, поэтому заголовок едет с ответом.
        const headers: Record<string, string> = {};
        for (const name of ['content-type', 'content-disposition', 'content-length']) {
          const value = response.headers.get(name);
          if (value) headers[name] = value;
        }
        return { status: response.status, headers, bytes: new Uint8Array(buffer) };
      }
      throw lastError || new Error('Бэкенд не ответил');
    },
  };
}

export { createBackendHttp, DEFAULT_BASE };
