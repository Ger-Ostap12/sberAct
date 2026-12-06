import { log } from '../log';
import { diagnosticEntries } from '../diagnostics';

// Запись из окна должна доехать до журнала приложения и до main: консоль на
// машине юриста недоступна, а ПДн в журнал попасть не должны.

afterEach(() => {
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  vi.restoreAllMocks();
});

describe('журнал окна', () => {
  it('предупреждение попадает в журнал с операцией и уходит в main', () => {
    const record = vi.fn(async () => ({ incidentId: 'x' }));
    (window as unknown as { electronAPI?: unknown }).electronAPI = { diagnosticsRecord: record };

    log.warn('Реестр кредиторов: пропущено негодных записей — 2', 'Загрузка реестра');

    const entry = diagnosticEntries().at(-1)!;
    expect(entry.level).toBe('warning');
    expect(entry.operation).toBe('Загрузка реестра');
    expect(entry.message).toContain('пропущено негодных записей');
    expect(record).toHaveBeenCalled();
  });

  it('отказ записывается с номером сбоя и разобранным текстом', () => {
    const failure = log.failure(
      new Error('HTTP 500: {"detail":"Internal Server Error"}'),
      'Не удалось загрузить реестр кредиторов.',
    );

    expect(failure.userMessage).toBe('Не удалось загрузить реестр кредиторов.');
    expect(failure.incidentId).toBeTruthy();
    expect(
      diagnosticEntries().some((e) => e.incidentId === failure.incidentId && e.level === 'error'),
    ).toBe(true);
  });

  it('ПДн в журнал не попадают', () => {
    log.info('Проверка: Иванов Иван Иванович, ИНН 123456789012', 'Разбор');

    const written = diagnosticEntries()
      .map((e) => e.message)
      .join('\n');
    expect(written).not.toContain('Иванов Иван Иванович');
    expect(written).not.toContain('123456789012');
  });

  it('отказ канала в main не ломает запись', () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      diagnosticsRecord: () => {
        throw new Error('канал закрыт');
      },
    };

    expect(() => log.info('окно закрывается', 'Выход')).not.toThrow();
  });
});
