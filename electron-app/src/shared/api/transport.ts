// Транспорт к бэкенду: один путь для окна Electron (через мост в main) и для
// браузера (прямой fetch). Слой запросов по сущностям зовёт только его.
//
// Отказы наружу уходят только как AppError — см. appError.ts.
import { AppError, networkError, responseError, toAppError } from './appError';

// В десктопе запрос уходит в main через мост, в браузере — прямым fetch.
// Браузерный режим закрыт (бэкенд страницу не отдаёт), но ветка остаётся
// рабочей: на ней держатся тесты транспорта.

const BASE_URLS = ['http://127.0.0.1:8000', 'http://localhost:8000', 'http://wsl.localhost:8000'];

/** Хост, ответивший первым: дальше ходим сразу в него, без перебора. */
let liveBase: string | null = null;

/**
 * POST-пути, которые безопасно повторить: повторный вызов даёт ровно то же
 * состояние, что и один. Это переключатели жизненного цикла сайдкаров, а не
 * создание работы. Всё остальное (конвертация, анализ, генерация) от повтора
 * удваивает работу: сетевой сбой ПОСЛЕ того, как сервер принял запрос,
 * неотличим от сбоя до, а вторая попытка породит вторую задачу.
 */
const IDEMPOTENT_POST_PATHS = new Set(['/converter/start', '/converter/stop', '/llm/warmup']);

/** Простой, после которого сокет в пуле браузера может быть уже закрыт сервером. */
const STALE_SOCKET_AFTER_MS = 5000;

/**
 * Предел ожидания ответа. Нужен любому запросу: без него упавший бэкенд даёт
 * не отказ, а вечный спиннер. Долгая работа (OCR, доочистка) у нас устроена
 * задачами — запрос ставит её в очередь и отвечает сразу, поэтому общий предел
 * щедрый, а не равный времени конвертации.
 */
const REQUEST_TIMEOUT_MS = 120000;

/** Опции запроса поверх HTTP-метода: повторяемость и предел ожидания. */
interface RequestOpts {
  idempotent?: boolean | undefined;
  timeoutMs?: number | undefined;
}

/** Отказ по истечении ожидания: отличается от сетевого — сервис ответа не дал. */
function timeoutError(pathname: string, ms: number): AppError {
  return new AppError({
    kind: 'network',
    userMessage: 'Сервис не ответил за отведённое время. Повторите действие.',
    detail: `Ожидание ответа ${pathname} превысило ${ms} мс`,
  });
}

/**
 * Запрос со сторожем времени. Свой `signal` вызывающей стороны сохраняется:
 * сработает тот, что раньше.
 */
async function fetchWithTimeout(
  url: string,
  options: RequestInit | undefined,
  ms: number,
): Promise<Response> {
  const controller = new AbortController();
  const outer = options?.signal;
  const abort = () => controller.abort();
  if (outer) {
    if (outer.aborted) abort();
    else outer.addEventListener('abort', abort);
  }
  const timer = setTimeout(abort, ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', abort);
  }
}

/** Ожидание моста: прервать запрос в main нельзя, но ждать его вечно незачем. */
async function withDeadline<T>(work: Promise<T>, pathname: string, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeoutError(pathname, ms)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Время последнего успешного ответа; 0 — соединения ещё не было. */
let lastContactAt = 0;

/** Сброс запомненного хоста — для тестов. */
export function resetLiveBase(): void {
  liveBase = null;
  lastContactAt = 0;
}

/**
 * Прогрев соединения перед неповторяемым запросом.
 *
 * После простоя браузер переиспользует keep-alive сокет, который uvicorn уже
 * закрыл (timeout_keep_alive), и первый запрос падает без ответа — в консоли
 * это выглядит как «CORS policy: No Access-Control-Allow-Origin», хотя CORS
 * исправен и backend жив. Раньше это лечила вторая попытка на тот же хост, но
 * повторять создание задачи нельзя. Поэтому удар о протухший сокет принимает
 * на себя дешёвый GET, который повторить можно.
 */
async function warmConnection(): Promise<void> {
  try {
    await fetchBackend('/health');
  } catch {
    // Не достучались — пусть об этом сообщит основной запрос, а не прогрев.
  }
}

/**
 * Мост Electron: HTTP выполняет main, окно только называет ручку. Описание
 * запроса должно пережить структурное копирование IPC, поэтому тело
 * раскладывается на поля и байты — FormData и Blob через IPC не ходят.
 */
interface BackendBridge {
  backendRequest: (descriptor: {
    path: string;
    method: string;
    query?: Record<string, string> | undefined;
    body?: unknown;
    idempotent?: boolean | undefined;
  }) => Promise<{ status: number; headers: Record<string, string>; bytes: Uint8Array }>;
}

function bridge(): BackendBridge | undefined {
  const api = (window as unknown as { electronAPI?: Partial<BackendBridge> }).electronAPI;
  return api && typeof api.backendRequest === 'function' ? (api as BackendBridge) : undefined;
}

async function describeBody(body: BodyInit | null | undefined): Promise<unknown> {
  if (body === undefined || body === null) return { kind: 'none' };
  if (typeof body === 'string') return { kind: 'json', value: body };
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const fields: [string, string][] = [];
    const files: { field: string; name: string; type: string; bytes: Uint8Array }[] = [];
    for (const [name, value] of Array.from(body.entries())) {
      if (typeof value === 'string') {
        fields.push([name, value]);
      } else {
        files.push({
          field: name,
          name: value.name || 'file',
          type: value.type || 'application/octet-stream',
          bytes: new Uint8Array(await value.arrayBuffer()),
        });
      }
    }
    return { kind: 'multipart', fields, files };
  }
  throw new AppError({
    kind: 'unknown',
    userMessage: 'Приложение не смогло подготовить запрос к сервису.',
    detail: 'Неподдерживаемое тело запроса для моста Electron',
  });
}

/** Запрос через main. Ответ собираем обратно в Response: разбор не меняется. */
async function fetchViaBridge(
  api: BackendBridge,
  pathname: string,
  options?: RequestInit,
  opts?: RequestOpts,
): Promise<Response> {
  const [path = pathname, search] = pathname.split('?');
  const query = search ? Object.fromEntries(new URLSearchParams(search)) : undefined;
  const answer = await api.backendRequest({
    path,
    method: (options?.method ?? 'GET').toUpperCase(),
    query,
    body: await describeBody(options?.body),
    idempotent: opts?.idempotent === true,
  });
  return bridgeResponse(answer);
}

/**
 * Ответ моста в виде Response: вызывающая сторона не должна знать, пришёл он
 * по fetch или через IPC. Своя обёртка, а не `new Response`, потому что
 * конструктор есть не во всех средах, где этот код проверяется.
 */
function bridgeResponse(answer: {
  status: number;
  headers: Record<string, string>;
  bytes: Uint8Array;
}): Response {
  const headers = new Map(
    Object.entries(answer.headers || {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const text = () => Promise.resolve(new TextDecoder().decode(answer.bytes));
  return {
    ok: answer.status >= 200 && answer.status < 300,
    status: answer.status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    text,
    json: () => text().then((body) => (body ? JSON.parse(body) : null)),
    blob: () =>
      Promise.resolve(
        new Blob([new Uint8Array(answer.bytes).buffer], {
          type: headers.get('content-type') || 'application/octet-stream',
        }),
      ),
    arrayBuffer: () => Promise.resolve(new Uint8Array(answer.bytes).buffer),
  } as unknown as Response;
}

/**
 * Запрос к backend с перебором хостов.
 *
 * Перебор идёт ТОЛЬКО по сетевому отказу (fetch отклонён). HTTP-ошибка — это
 * ответ живого хоста, и она возвращается как есть: раньше 502 уводил перебор
 * дальше, наружу летела ошибка от последней базы (wsl.localhost), а настоящая
 * причина терялась — в консоли это выглядело как три разных сбоя вместо одного.
 *
 * Повтор с тем же options технически безопасен (FormData/Blob — не потоки,
 * fetch сериализует тело заново), но семантически — нет: см.
 * `IDEMPOTENT_POST_PATHS`.
 */
export async function fetchBackend(
  pathname: string,
  options?: RequestInit,
  opts?: RequestOpts,
): Promise<Response> {
  const timeoutMs = opts?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const desktop = bridge();
  if (desktop) {
    // Отказ самого моста (канал не описан, main не ответил) наружу уходит
    // таким же AppError, как и отказ бэкенда: вызывающей стороне разницы нет.
    let res: Response;
    try {
      res = await withDeadline(
        fetchViaBridge(desktop, pathname, options, opts),
        pathname,
        timeoutMs,
      );
    } catch (e) {
      throw toAppError(e, `Запрос ${pathname} не удался`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw responseError(res.status, text, `Запрос ${pathname} не удался`);
    }
    return res;
  }

  const method = (options?.method ?? 'GET').toUpperCase();
  // GET/HEAD/DELETE идемпотентны по семантике HTTP; из POST — явный список и
  // запросы с ключом идемпотентности (job_key конвертера).
  const retriable =
    method === 'GET' ||
    method === 'HEAD' ||
    method === 'DELETE' ||
    IDEMPOTENT_POST_PATHS.has(pathname) ||
    opts?.idempotent === true;

  // Первый запрос после простоя рискует попасть на протухший сокет. Для
  // повторяемых это лечит вторая попытка, для остальных — прогрев.
  if (!retriable && lastContactAt && Date.now() - lastContactAt > STALE_SOCKET_AFTER_MS) {
    await warmConnection();
  }

  // Живой хост — первым, но остальные держим в запасе: он мог отвалиться.
  // Неповторяемый запрос запаса не получает: BASE_URLS — псевдонимы ОДНОГО
  // бэкенда, и уход на соседний даёт тот же дубль, что и вторая попытка.
  const ordered = liveBase
    ? retriable
      ? [liveBase, ...BASE_URLS.filter((b) => b !== liveBase)]
      : [liveBase]
    : [...BASE_URLS];
  const attemptsPerHost = retriable ? 2 : 1;
  let lastError: unknown;

  for (const base of ordered) {
    for (let attempt = 0; attempt < attemptsPerHost; attempt++) {
      let res: Response;
      try {
        res = await fetchWithTimeout(`${base}${pathname}`, options, timeoutMs);
      } catch (e) {
        // Прерывание по сторожу времени — не повод обходить соседние хосты:
        // бэкенд один, и он просто не успел ответить.
        if (e instanceof DOMException && e.name === 'AbortError')
          throw options?.signal?.aborted
            ? toAppError(e, 'Запрос отменён')
            : timeoutError(pathname, timeoutMs);
        lastError = e; // сетевой отказ: вторая попытка, затем следующий хост
        continue;
      }
      liveBase = base;
      lastContactAt = Date.now();
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        // Структурный detail конвертера ({code, message, hint}) разбираем здесь,
        // пока ответ в руках: иначе наружу уедет «[object Object]».
        throw responseError(res.status, text, `Запрос ${pathname} не удался`);
      }
      return res;
    }
    if (base === liveBase) liveBase = null; // хост молчит — ищем заново
  }

  throw networkError(lastError);
}

/** Достаёт имя файла из Content-Disposition, иначе fallback. */
export function fileNameFromResponse(res: Response, fallback: string): string {
  const cd = res.headers.get('Content-Disposition') || '';
  // filename* читаем ПЕРВЫМ: в нём кириллица, а в обычном filename — её ASCII-замена.
  const utf8 = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8) return decodeURIComponent((utf8[1] ?? '').trim());
  const match = cd.match(/filename="?([^";]+)"?/i);
  return match ? decodeURIComponent((match[1] ?? '').trim()) : fallback;
}
