import { webApi, getBackendDiagnostics } from '../webApi';
import { resetLiveBase } from '../transport';
import { isAppError } from '../appError';

// Без сторожа времени упавший бэкенд даёт не отказ, а вечный спиннер: запрос
// висит, форма ждёт, юристу не показано ничего. Проверяем именно это.

const never = (options?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    options?.signal?.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError')),
    );
  });

beforeEach(() => {
  resetLiveBase();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe('сторож времени на запросах', () => {
  it('молчащий бэкенд даёт отказ по таймауту, а не вечное ожидание', async () => {
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => never(options));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;

    const pending = webApi.getBanks().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(120000);
    const failed = await pending;

    expect(isAppError(failed) && failed.kind).toBe('network');
    expect(isAppError(failed) && failed.userMessage).toMatch(/не ответил за отведённое время/);
    // Сторож прервал запрос, а не ушёл перебирать псевдонимы того же бэкенда.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('до истечения срока запрос не прерывается', async () => {
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => never(options));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;

    const pending = webApi.getBanks().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(119000);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    expect(isAppError(await pending)).toBe(true);
  });

  it('диагностику ждём свои две секунды, а не общий предел', async () => {
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => never(options));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;

    const pending = getBackendDiagnostics().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(2000);

    expect(isAppError(await pending)).toBe(true);
  });

  it('мост Electron тоже не ждут вечно: прервать main нельзя, ждать незачем', async () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      backendRequest: () => new Promise(() => undefined),
    };

    const pending = webApi.getBanks().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(120000);
    const failed = await pending;

    expect(isAppError(failed) && failed.kind).toBe('network');
    expect(isAppError(failed) && failed.failure.detail).toMatch(/\/banks/);
  });
});
