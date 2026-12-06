// Единая модель отказа интерфейса и единственное место, где отказ бэкенда,
// конвертера или файловой системы превращается в русский текст.
//
// Разбирать приходится здесь, потому что форм отказа несколько: мост Electron
// кладёт тело ответа в текст ошибки («HTTP 400: {…}»), бэкенд отвечает
// конвертом `detail`, а сетевой сбой приходит сообщением браузера.

/** Вид отказа: по нему интерфейс решает, что предлагать юристу. */
export type AppErrorKind = 'network' | 'backend' | 'validation' | 'converter' | 'fs' | 'unknown';

/**
 * Разобранный отказ в виде простого объекта: его держат в состоянии React,
 * спредят и пишут в диагностику, поэтому класс здесь не годится.
 */
export interface AppFailure {
  kind: AppErrorKind;
  /** Что показать юристу. */
  userMessage: string;
  // `| undefined` явно: поля собираются из ответа, где их может не быть,
  // и при exactOptionalPropertyTypes отсутствие и undefined — разные вещи.
  /** Что с этим делать — отдельной строкой под сообщением. */
  hint?: string | undefined;
  /** Машинный код конвертера (NOT_A_PDF, CANCELLED и прочие). */
  code?: string | undefined;
  status?: number | undefined;
  incidentId?: string | undefined;
  /** Техническая подробность для журнала, юристу не показывается. */
  detail?: string | undefined;
}

/**
 * Отказ, который бросает слой API. Ничего, кроме `AppError`, наружу из
 * транспорта не летит: вызывающей стороне не нужно знать, сломалась сеть,
 * ответил бэкенд или отказал конвертер.
 */
export class AppError extends Error {
  readonly failure: AppFailure;
  /** Исходная ошибка — только для журнала. */
  readonly reason: unknown;

  constructor(failure: AppFailure, reason?: unknown) {
    super(failure.userMessage);
    this.name = 'AppError';
    this.failure = failure;
    this.reason = reason;
  }

  get kind(): AppErrorKind {
    return this.failure.kind;
  }

  get userMessage(): string {
    return this.failure.userMessage;
  }

  get detail(): string | undefined {
    return this.failure.detail;
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/** Сервера нет вовсе: «Failed to fetch» — сообщение браузера, по нему юристу нечего делать. */
export const OFFLINE_TEXT =
  'Сервис приложения не отвечает. Проверьте, что программа запущена, и повторите действие.';

const OFFLINE_PATTERNS = [
  /failed to fetch/i,
  /all backend hosts failed/i,
  /backend недоступен/i,
  /networkerror/i,
  /err_connection/i,
  /load failed/i,
  /ECONNREFUSED|ENOTFOUND|fetch failed/i,
];

/** Тело ответа: «HTTP 404: {"detail": …}» — формат обоих наших слоёв. */
const HTTP_MESSAGE = /^HTTP (\d{3}):\s*([\s\S]*)$/;

/**
 * Вид отказа по коду ответа. Всё, что ответил живой бэкенд, — `backend`;
 * различать 404 и 410 интерфейсу позволяет `status`, а не вид.
 */
function kindOf(status: number): AppErrorKind {
  if (status === 422 || status === 400) return 'validation';
  return 'backend';
}

function localFailure(message: string): AppFailure | null {
  if (/EACCES|EPERM|Permission denied|WinError (?:5|32)\b/i.test(message))
    return {
      userMessage: 'Нет доступа к файлу или папке.',
      hint: 'Проверьте права доступа. Если документ открыт в Word, закройте его.',
      code: 'ACCESS_DENIED',
      kind: 'fs',
      detail: message,
    };
  if (/ENOENT|FileNotFoundError|No such file|WinError 2\b/i.test(message))
    return {
      userMessage: 'Не найден необходимый файл.',
      hint: 'Проверьте наличие документа или компонентов приложения.',
      code: 'FILE_NOT_FOUND',
      kind: 'fs',
      detail: message,
    };
  if (/ENOSPC|No space left|WinError 112\b/i.test(message))
    return {
      userMessage: 'Недостаточно свободного места на диске.',
      hint: 'Освободите место или выберите другой диск.',
      code: 'DISK_FULL',
      kind: 'fs',
      detail: message,
    };
  return null;
}

/** Уже разобранный отказ: его собрал слой API, разбирать второй раз нечего. */
function asParsed(e: unknown): AppFailure | null {
  if (!e || typeof e !== 'object') return null;
  if (e instanceof AppError) return e.failure;
  if (e instanceof Error && !(e as Partial<AppFailure>).kind) return null;
  const object = e as Partial<AppFailure> & { message?: string; error?: string };
  const message =
    typeof object.userMessage === 'string'
      ? object.userMessage
      : typeof object.message === 'string'
        ? object.message
        : object.error;
  if (!message || /^HTTP\b|^HTTP error!|failed to fetch|fetch failed/i.test(message)) return null;
  return {
    userMessage: message,
    kind: object.kind || 'unknown',
    hint: object.hint,
    code: object.code,
    incidentId: object.incidentId,
    status: object.status,
    detail: object.detail,
  };
}

/**
 * Тело отказа. `detail` приходит в трёх видах, и это проверено на живом
 * конвертере: объектом ({code, message, hint}) у отказов конвертации, строкой
 * («Задача не найдена.») у 404, и отсутствует вовсе на 500 и на HTML от прокси.
 */
const CODE_TEXT: Record<string, [string, string]> = {
  NOT_A_PDF: ['Выбранный файл не является PDF.', 'Выберите документ в формате PDF.'],
  PDF_CORRUPTED: [
    'PDF повреждён или имеет неподдерживаемую структуру.',
    'Сохраните документ заново и повторите попытку.',
  ],
  PDF_ENCRYPTED: ['PDF защищён паролем.', 'Снимите защиту или выберите другой документ.'],
  OUT_OF_MEMORY: [
    'Недостаточно оперативной памяти.',
    'Закройте другие программы и повторите операцию.',
  ],
  CANCELLED: ['Конвертация отменена.', 'При необходимости запустите её заново.'],
  INTERRUPTED: ['Конвертация была прервана.', 'Повторите конвертацию.'],
};

/** Коды, которые выдаёт конвертер: отказ его, а не бэкенда. */
const CONVERTER_CODES = new Set(Object.keys(CODE_TEXT));

function publicText(text: string | undefined, fallback: string): string {
  return text && /[А-ЯЁа-яё]/.test(text) && !/Traceback|^HTTP|^TypeError:|^Error:/.test(text)
    ? text
    : fallback;
}

function fromBody(status: number, body: string, fallback: string): AppFailure {
  const kind = kindOf(status);
  const statusMessage: Record<number, string> = {
    413: 'Файл слишком большой. Выберите файл меньшего размера.',
    415: 'Формат файла не поддерживается.',
    422: 'Проверьте заполнение обязательных полей.',
    504: 'Сервис не успел выполнить операцию. Повторите попытку позже.',
  };
  let detail: unknown;
  let isJson = true;
  try {
    detail = (JSON.parse(body) as { detail?: unknown })?.detail;
  } catch {
    isJson = false;
  }

  if (Array.isArray(detail))
    return {
      userMessage: 'Проверьте заполнение обязательных полей.',
      hint: 'Повторите действие после исправления формы.',
      code: 'INVALID_REQUEST',
      status,
      kind: 'validation',
    };
  if (detail && typeof detail === 'object') {
    const d = detail as {
      code?: string;
      message?: string;
      hint?: string;
      detail?: string;
      incidentId?: string;
    };
    const local = localFailure(d.message || '');
    // Файловый отказ узнаётся по тексту и ведёт себя как файловый, даже если
    // приехал в ответе бэкенда: код и подсказка берутся наши, не серверные.
    if (local) return { ...local, status, incidentId: d.incidentId };
    return {
      userMessage: publicText(
        d.message,
        CODE_TEXT[d.code || '']?.[0] || statusMessage[status] || fallback,
      ),
      hint: publicText(
        d.hint,
        CODE_TEXT[d.code || '']?.[1] || 'Откройте «Подробности» и сохраните отчёт.',
      ),
      code: d.code,
      status,
      kind: d.code && CONVERTER_CODES.has(d.code) ? 'converter' : kind,
      detail: d.detail || (d.message && !/[А-ЯЁа-яё]/.test(d.message) ? d.message : undefined),
      incidentId: d.incidentId,
    };
  }
  if (typeof detail === 'string' && detail.trim()) {
    const local = localFailure(detail);
    return {
      ...(local || {
        userMessage: publicText(detail.trim(), statusMessage[status] || fallback),
        detail: !/[А-ЯЁа-яё]/.test(detail) ? detail : undefined,
      }),
      status,
      kind: local ? 'fs' : kind,
    };
  }
  // Не JSON, а короткая строка — это объяснение от бэкенда («Конвертер не
  // запущен»), и терять его нельзя: других следов причины может не остаться.
  // HTML от прокси, обрывки JSON и длинные простыни наружу не показываем.
  const plain = !isJson && body.trim().length <= 200 && !/^\s*[<{[]/.test(body) ? body.trim() : '';
  const raw = body.slice(0, 500) || undefined;
  if (status >= 500) {
    return {
      userMessage: publicText(plain, statusMessage[status] || fallback),
      hint: 'Откройте «Подробности» и сохраните отчёт об ошибке.',
      status,
      kind,
      detail: raw,
    };
  }
  return {
    userMessage: publicText(plain, statusMessage[status] || fallback),
    status,
    kind,
    detail: raw,
  };
}

/**
 * Приводит что угодно, прилетевшее в catch, к показываемому отказу.
 * `fallback` — чем подписать отказ без объяснения от сервера («Конвертация не удалась»).
 */
export function toAppFailure(e: unknown, fallback = 'Запрос не удался'): AppFailure {
  const parsed = asParsed(e);
  if (parsed) {
    const known = localFailure(parsed.userMessage);
    if (known) return { ...parsed, ...known };
    if (
      !/[А-ЯЁа-яё]/.test(parsed.userMessage) ||
      /Traceback|WinError|ENOENT|EACCES/.test(parsed.userMessage)
    )
      return {
        ...parsed,
        userMessage: fallback,
        detail: parsed.detail || parsed.userMessage,
        hint: parsed.hint || 'Откройте «Подробности» и сохраните отчёт.',
      };
    return parsed;
  }

  const object =
    e && typeof e === 'object' ? (e as { message?: string; error?: string }) : undefined;
  const message =
    e instanceof Error
      ? e.message
      : typeof e === 'string'
        ? e
        : object?.message || object?.error || '';
  if (!message) return { userMessage: fallback, kind: 'unknown' };

  if (OFFLINE_PATTERNS.some((p) => p.test(message))) {
    return { userMessage: OFFLINE_TEXT, kind: 'network', detail: message };
  }

  const legacy = /HTTP error! status: (\d{3})(?:, message: ([\s\S]*))?/.exec(message);
  if (legacy) return fromBody(Number(legacy[1]), legacy[2] || '', fallback);
  const http = HTTP_MESSAGE.exec(
    message.replace(/^Error invoking remote method [^:]+:\s*(?:Error:\s*)?/, ''),
  );
  if (http) return fromBody(Number(http[1]), http[2] ?? '', fallback);

  const local = localFailure(message);
  if (local) return local;
  const technical =
    !/[А-ЯЁа-яё]/.test(message) ||
    /Traceback|WinError|ENOENT|EACCES|ECONN|^Error:|^TypeError:|^Internal Server Error|<html/i.test(
      message,
    );
  if (technical)
    return {
      userMessage: fallback,
      hint: 'Откройте «Подробности» и сохраните отчёт.',
      kind: 'unknown',
      detail: message,
    };
  return { userMessage: message, kind: 'unknown' };
}

/** Любой отказ — в `AppError`: слой API не выпускает наружу ничего другого. */
export function toAppError(e: unknown, fallback = 'Запрос не удался'): AppError {
  if (e instanceof AppError) return e;
  return new AppError(toAppFailure(e, fallback), e);
}

/** Отказ со стороны, которая держит ответ в руках: статус и тело известны. */
export function responseError(
  status: number,
  body: string,
  fallback = 'Запрос не удался',
): AppError {
  return new AppError(fromBody(status, body, fallback));
}

/** Сеть не дошла до бэкенда вовсе. */
export function networkError(reason?: unknown): AppError {
  return new AppError(
    { kind: 'network', userMessage: OFFLINE_TEXT, detail: detailOf(reason) },
    reason,
  );
}

function detailOf(reason: unknown): string | undefined {
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' && reason ? reason : undefined;
}
