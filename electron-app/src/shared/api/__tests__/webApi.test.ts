import type { MockedFunction } from 'vitest';
import { webApi } from '../webApi';
import { fileNameFromResponse, resetLiveBase } from '../transport';
import { isAppError, OFFLINE_TEXT } from '../appError';

// Мокаем сеть и браузерные API скачивания.
const okJson = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body, text: async () => '' }) as unknown as Response;
const okBlob = (headers: Record<string, string> = {}) =>
  ({
    ok: true,
    status: 200,
    blob: async () => new Blob(['data']),
    headers: { get: (k: string) => headers[k] || null },
  }) as unknown as Response;

beforeEach(() => {
  (global as any).URL.createObjectURL = vi.fn(() => 'blob:mock');
  (global as any).URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  resetLiveBase(); // выбранный хост живёт в модуле — иначе тесты цепляются друг за друга
});
afterEach(() => vi.restoreAllMocks());

describe('webApi.analyzeDocument', () => {
  it('POST /analyze-document с FormData из File', async () => {
    const fetchMock = vi.fn(async () => okJson({ success: true, data: { x: 1 } }));
    (global as any).fetch = fetchMock;

    const res = await webApi.analyzeDocument(new File(['x'], 'zayavlenie.docx'));

    expect(res).toEqual({ success: true, data: { x: 1 } });
    const [url, opts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain('/analyze-document');
    expect(opts.method).toBe('POST');
    expect(opts.body).toBeInstanceOf(FormData);
  });

  it('флаг LLM-проверки уходит в FormData', async () => {
    const fetchMock = vi.fn(async () => okJson({ success: true }));
    (global as any).fetch = fetchMock;

    await webApi.analyzeDocument(new File(['x'], 'z.docx'), false);
    const [, выкл] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((выкл.body as FormData).get('llm')).toBe('false');

    await webApi.analyzeDocument(new File(['x'], 'z.docx'), true);
    const [, вкл] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((вкл.body as FormData).get('llm')).toBe('true');
  });

  it('без флага проверка считается включённой', async () => {
    const fetchMock = vi.fn(async () => okJson({ success: true }));
    (global as any).fetch = fetchMock;
    await webApi.analyzeDocument(new File(['x'], 'z.docx'));
    const [, opts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((opts.body as FormData).get('llm')).toBe('true');
  });

  it('выбор из диалога приложения в браузере не поддержан', async () => {
    (global as any).fetch = vi.fn();
    await expect(webApi.analyzeDocument({ id: 'f1', name: 'f.docx' })).rejects.toThrow(/браузере/);
  });
});

describe('webApi.analyzeText', () => {
  it('флаг LLM-проверки уходит в тело', async () => {
    const fetchMock = vi.fn(async () => okJson({ success: true }));
    (global as any).fetch = fetchMock;

    await webApi.analyzeText('текст', 3, false);
    const [, выкл] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(выкл.body))).toEqual({ text: 'текст', page_count: 3, llm: false });

    await webApi.analyzeText('текст');
    const [, поумолчанию] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(поумолчанию.body)).llm).toBe(true);
  });
});

describe('webApi.getBanks', () => {
  it('GET /banks возвращает список банков', async () => {
    const banks = [
      { display: 'Сбербанк', inn: '1', ogrn: '2', address: 'a', aliases: ['сбербанк'] },
    ];
    const fetchMock = vi.fn(async () => okJson(banks));
    (global as any).fetch = fetchMock;

    const res = await webApi.getBanks();

    expect(res).toEqual(banks);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(String(url)).toContain('/banks');
  });
});

describe('webApi.generateDocument', () => {
  it('POST /generate-document с JSON', async () => {
    const fetchMock = vi.fn(async () => okJson({ success: true, document_id: 'd1' }));
    (global as any).fetch = fetchMock;

    const res = await webApi.generateDocument({ template_type: 't', data: {} });

    expect(res).toEqual({ success: true, document_id: 'd1' });
    const [url, opts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain('/generate-document');
    expect(opts.method).toBe('POST');
  });
});

describe('webApi.downloadAllDocuments', () => {
  it('скачивает ZIP как blob и возвращает success', async () => {
    (global as any).fetch = vi.fn(async () => okBlob());
    const res = await webApi.downloadAllDocuments({ document_ids: 'a,b', download_path: '' });
    expect(res.success).toBe(true);
    expect((global as any).URL.createObjectURL).toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
  });

  it('ошибка backend → success:false', async () => {
    (global as any).fetch = vi.fn(
      async () =>
        ({
          ok: false,
          status: 500,
          text: async () => 'boom',
        }) as unknown as Response,
    );
    const res = await webApi.downloadAllDocuments({ document_ids: 'a', download_path: '' });
    expect(res.success).toBe(false);
  });
});

describe('webApi — недоступные в браузере операции', () => {
  it('selectFile и getExtractedData возвращают null', async () => {
    await expect(webApi.selectFile()).resolves.toBeNull();
    await expect(webApi.getExtractedData()).resolves.toBeNull();
  });
});

describe('fetchBackend — выбор хоста', () => {
  const FIRST = 'http://127.0.0.1:8000';
  const SECOND = 'http://localhost:8000';
  const netFail = () => Promise.reject(new TypeError('Failed to fetch'));

  it('HTTP-ошибка живого хоста НЕ уводит перебор дальше', async () => {
    // Регрессия: 502 от 127.0.0.1 гнал запрос на localhost и wsl.localhost,
    // и наружу летела ошибка от последнего — настоящая причина терялась.
    const fetchMock = vi.fn(
      async () =>
        ({
          ok: false,
          status: 502,
          text: async () => 'Конвертер не запущен',
        }) as unknown as Response,
    );
    (global as any).fetch = fetchMock;

    await expect(webApi.getBanks()).rejects.toThrow(/Конвертер не запущен/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(String(url)).toContain(FIRST);
  });

  it('протухшее keep-alive соединение: вторая попытка на ТОТ ЖЕ хост спасает', async () => {
    // Регрессия: после простоя браузер переиспользует закрытый сокет, POST падает
    // без ответа. Сам он неидемпотентные запросы не повторяет — повторяем мы.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(netFail) // протухший сокет
      .mockImplementationOnce(async () => okJson([{ display: 'Сбер' }]));
    (global as any).fetch = fetchMock;

    await expect(webApi.getBanks()).resolves.toEqual([{ display: 'Сбер' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Оба раза — в ПЕРВЫЙ хост, а не уход на соседний
    expect(String(fetchMock.mock.calls[0]![0])).toContain(FIRST);
    expect(String(fetchMock.mock.calls[1]![0])).toContain(FIRST);
  });

  it('хост молчит дважды — уходим на следующий', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(netFail)
      .mockImplementationOnce(netFail)
      .mockImplementationOnce(async () => okJson([{ display: 'Сбер' }]));
    (global as any).fetch = fetchMock;

    await expect(webApi.getBanks()).resolves.toEqual([{ display: 'Сбер' }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2]![0])).toContain(SECOND);
  });

  it('живой хост запоминается: второй запрос идёт сразу в него', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(netFail) // 127.0.0.1 молчит
      .mockImplementationOnce(netFail) // и со второй попытки тоже
      .mockImplementation(async () => okJson([]));
    (global as any).fetch = fetchMock;

    await webApi.getBanks(); // 127.0.0.1 ×2 → localhost
    await webApi.getBanks(); // должен пойти сразу в localhost

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(String(fetchMock.mock.calls[3]![0])).toContain(SECOND);
  });

  it('все хосты мертвы — наружу сетевая ошибка', async () => {
    const fetchMock = vi.fn(netFail);
    (global as any).fetch = fetchMock;

    // Наружу уходит AppError: «Failed to fetch» юристу ничего не говорит,
    // техническая причина остаётся в detail для диагностики.
    const failed = await webApi.getBanks().catch((e: unknown) => e);
    expect(isAppError(failed) && failed.kind).toBe('network');
    expect(isAppError(failed) && failed.failure.detail).toMatch(/Failed to fetch/);
    expect(fetchMock).toHaveBeenCalledTimes(6); // 3 базы × 2 попытки
  });
});

describe('fetchBackend — что можно повторять', () => {
  const FIRST = 'http://127.0.0.1:8000';
  const netFail = () => Promise.reject(new TypeError('Failed to fetch'));
  const pdf = () => new File(['x'], 'скан.pdf', { type: 'application/pdf' });

  it('неидемпотентный POST не повторяется: одна попытка на хост', async () => {
    // Сетевой сбой ПОСЛЕ того, как сервер принял /convert/scan, неотличим от
    // сбоя до — повтор породил бы вторую OCR-задачу на том же документе.
    const fetchMock = vi.fn(netFail);
    (global as any).fetch = fetchMock;

    await expect(webApi.convertScan(pdf())).rejects.toThrow(OFFLINE_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(3); // 3 базы × 1 попытка, а не 6
  });

  it('идемпотентный POST (/converter/start) вторую попытку сохраняет', async () => {
    // Ради него ретрай и вводился: после простоя первый запрос уходит в
    // протухший keep-alive сокет. Повторный запуск уже запущенного конвертера
    // ничего не ломает.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(netFail)
      .mockImplementationOnce(async () => okJson({ ok: true }));
    (global as any).fetch = fetchMock;

    await expect(webApi.converterStart()).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]![0])).toContain(FIRST);
  });

  it('при известном живом хосте неидемпотентный POST не уходит на его псевдонимы', async () => {
    // 127.0.0.1 и localhost — ОДИН backend: уход на соседа это тот же дубль.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okJson([])) // GET /banks — хост найден
      .mockImplementation(netFail);
    (global as any).fetch = fetchMock;

    await webApi.getBanks();
    await expect(webApi.convertNative(pdf())).rejects.toThrow(OFFLINE_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(2); // GET + ровно один POST
  });

  it('после простоя перед неповторяемым POST идёт прогрев GET /health', async () => {
    // Прогрев принимает на себя удар о протухший сокет вместо самого POST —
    // так неповторяемый запрос сохраняет устойчивость, не рискуя дублем.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okJson([])) // GET /banks — контакт есть
      .mockImplementationOnce(netFail) // прогрев напоролся на протухший сокет
      .mockImplementationOnce(async () => okJson({ status: 'ok' })) // и повторился
      .mockImplementationOnce(async () => okJson({ job_id: 'j1' })); // сам POST
    (global as any).fetch = fetchMock;

    await webApi.getBanks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000); // прошла минута
    await expect(webApi.convertNative(pdf())).resolves.toEqual({ job_id: 'j1' });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(String(fetchMock.mock.calls[1]![0])).toContain('/health');
    expect(String(fetchMock.mock.calls[3]![0])).toContain('/convert/native');
  });

  it('без простоя прогрева нет — лишнего запроса не появляется', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => okJson([]))
      .mockImplementationOnce(async () => okJson({ job_id: 'j1' }));
    (global as any).fetch = fetchMock;

    await webApi.getBanks();
    await expect(webApi.convertNative(pdf())).resolves.toEqual({ job_id: 'j1' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// Ключ идемпотентности: конвертер по тому же ключу отдаёт ту же задачу
// (reused: true), поэтому повтор запроса перестаёт быть опасным.
describe('job_key — повтор без второй конвертации', () => {
  const FIRST = 'http://127.0.0.1:8000';
  const netFail = () => Promise.reject(new TypeError('Failed to fetch'));
  const pdf = () => new File(['x'], 'скан.pdf', { type: 'application/pdf' });
  const bodyOf = (call: unknown[]) => (call[1] as RequestInit).body as FormData;

  it('ключ уходит в теле запроса /convert/scan', async () => {
    const fetchMock = vi.fn(async () => okJson({ job_id: 'j1' }));
    (global as any).fetch = fetchMock;

    await webApi.convertScan(pdf(), { iim: true }, 'key-123');
    expect(bodyOf(fetchMock.mock.calls[0]!).get('job_key')).toBe('key-123');
  });

  it('ключ уходит в теле запроса /convert/native', async () => {
    const fetchMock = vi.fn(async () => okJson({ job_id: 'j2' }));
    (global as any).fetch = fetchMock;

    await webApi.convertNative(pdf(), 'key-456');
    expect(bodyOf(fetchMock.mock.calls[0]!).get('job_key')).toBe('key-456');
  });

  it('С ключом сорвавшийся POST повторяется на тот же хост', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(netFail)
      .mockImplementationOnce(async () => okJson({ job_id: 'j3', reused: true }));
    (global as any).fetch = fetchMock;

    await expect(webApi.convertScan(pdf(), undefined, 'key-789')).resolves.toEqual({
      job_id: 'j3',
      reused: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]![0])).toContain(FIRST);
  });

  it('БЕЗ ключа повтора на тот же хост нет — одна попытка на хост', async () => {
    // Та же защита, что была: без ключа повтор означает вторую OCR-задачу.
    const fetchMock = vi.fn(netFail);
    (global as any).fetch = fetchMock;

    await expect(webApi.convertScan(pdf())).rejects.toThrow(OFFLINE_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(3); // 3 базы × 1, а не × 2
  });
});

// Имя архива считает бэкенд и кладёт в Content-Disposition двумя полями.
describe('fileNameFromResponse', () => {
  const ответ = (cd: string | null) => ({ headers: { get: () => cd } }) as unknown as Response;

  it('кириллицу берёт из filename*, а не из ASCII-замены', () => {
    const cd =
      'attachment; filename="13-10-2026.zip"; ' +
      "filename*=UTF-8''%D0%98%D0%B2%D0%B0%D0%BD%D0%BE%D0%B2%2013-10-2026.zip";
    expect(fileNameFromResponse(ответ(cd), 'x.zip')).toBe('Иванов 13-10-2026.zip');
  });

  it('без filename* берёт обычное имя', () => {
    const cd = 'attachment; filename="Sidorov_13-10-2026.zip"';
    expect(fileNameFromResponse(ответ(cd), 'x.zip')).toBe('Sidorov_13-10-2026.zip');
  });

  it('без заголовка отдаёт запасное имя', () => {
    expect(fileNameFromResponse(ответ(null), 'generated_documents.zip')).toBe(
      'generated_documents.zip',
    );
  });
});

it('сбор диагностики не зависает вместе с недоступным backend', async () => {
  vi.useFakeTimers();
  const { getBackendDiagnostics } = await import('../webApi');
  global.fetch = vi.fn(
    (_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new DOMException('Aborted', 'AbortError'));
        if (init?.signal?.aborted) abort();
        else init?.signal?.addEventListener('abort', abort, { once: true });
      }),
  ) as MockedFunction<typeof fetch>;
  try {
    const request = getBackendDiagnostics().catch((error) => error as Error);
    vi.advanceTimersByTime(2100);
    const error = await request;
    expect(error).toBeInstanceOf(Error);
    expect(global.fetch).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

describe('мост Electron: запрос выполняет main', () => {
  afterEach(() => {
    delete (window as any).electronAPI;
  });

  const answer = (body: unknown, status = 200) => ({
    status,
    headers: { 'content-type': 'application/json' },
    bytes: new TextEncoder().encode(JSON.stringify(body)),
  });

  it('в десктопе fetch из окна не идёт вовсе: адрес и токен знает main', async () => {
    const backendRequest = vi.fn(async () => answer({ running: true }));
    (window as any).electronAPI = { backendRequest };
    const fetchMock = vi.fn();
    (global as any).fetch = fetchMock;

    await webApi.converterStatus();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(backendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/converter/status', method: 'GET' }),
    );
  });

  it('FormData раскладывается на поля и байты: через IPC объект File не ходит', async () => {
    const backendRequest = vi.fn(async () => answer({ success: true }));
    (window as any).electronAPI = { backendRequest };
    (global as any).fetch = vi.fn();

    await webApi.analyzeDocument(new File([new Uint8Array([80, 75])], 'заявление.docx'));

    const descriptor = (
      backendRequest.mock.calls as unknown as [
        {
          path: string;
          body: { kind: string; fields: [string, string][]; files: { name: string }[] };
        },
      ][]
    )[0]![0] as {
      path: string;
      body: { kind: string; fields: [string, string][]; files: { name: string }[] };
    };
    expect(descriptor.path).toBe('/analyze-document');
    expect(descriptor.body.kind).toBe('multipart');
    expect(descriptor.body.fields).toEqual([['llm', 'true']]);
    expect(descriptor.body.files[0]!.name).toBe('заявление.docx');
  });

  it('строка запроса уезжает отдельным полем, а не внутри пути', async () => {
    const backendRequest = vi.fn(async () => answer({ lines: [] }));
    (window as any).electronAPI = { backendRequest };

    await webApi.convertLog('abc123', 50);

    expect(backendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/convert/log/abc123', query: { tail: '50' } }),
    );
  });

  it('отказ бэкенда остаётся отказом с тем же разбором', async () => {
    (window as any).electronAPI = {
      backendRequest: async () => ({
        status: 503,
        headers: { 'content-type': 'application/json' },
        bytes: new TextEncoder().encode(
          JSON.stringify({
            detail: { code: 'CONVERTER_UNAVAILABLE', message: 'Конвертер не запущен' },
          }),
        ),
      }),
    };

    await expect(webApi.convertHealth()).rejects.toThrow(/Конвертер не запущен/);
  });
});
