import { getApi, getElectronAPI, hasElectronAPI, toggleDevTools } from '../desktop';
import { analyzeDocument } from '@entities/document';
import { downloadAllDocuments, generateDocument } from '@entities/act';
import { diagnosticEntries } from '@shared/lib';
import { webApi } from '@shared/api';

const makeApi = () => ({
  isReady: vi.fn(() => true),
  selectFile: vi.fn(),
  saveFile: vi.fn(),
  readFile: vi.fn(),
  analyzeDocument: vi.fn(async () => ({ success: true }) as any),
  generateDocument: vi.fn(async () => ({ success: true, document_id: 'x' })),
  getTemplates: vi.fn(),
  getBanks: vi.fn(async () => []),
  downloadDocument: vi.fn(async () => ({ success: true })),
  downloadAllDocuments: vi.fn(async () => ({ success: true, filePath: '/tmp/a' })),
  getDownloadPaths: vi.fn(),
  getExtractedData: vi.fn(),
  toggleDevTools: vi.fn(),
});

afterEach(() => {
  delete (window as any).electronAPI;
  delete (window as any).openDevTools;
  vi.restoreAllMocks();
});

describe('hasElectronAPI', () => {
  it('false когда мост не инициализирован', () => {
    expect(hasElectronAPI()).toBe(false);
  });
  it('true когда electronAPI присутствует', () => {
    (window as any).electronAPI = makeApi();
    expect(hasElectronAPI()).toBe(true);
  });
});

describe('getElectronAPI', () => {
  it('кидает понятную ошибку без моста', () => {
    expect(() => getElectronAPI()).toThrow(/только в установленной программе/);
  });
  it('возвращает объект API когда он есть', () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    expect(getElectronAPI()).toBe(api);
  });
});

describe('обёртки делегируют в electronAPI', () => {
  it('analyzeDocument проксирует вход и флаг LLM-проверки', async () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    const picked = { id: 'f1', name: 'file.docx' };
    await analyzeDocument(picked);
    expect(api.analyzeDocument).toHaveBeenCalledWith(picked, true);
  });

  it('выключенная в настройках проверка не ставится', async () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    window.localStorage.setItem('sberact.llmHints.enabled', '0');
    try {
      const picked = { id: 'f1', name: 'file.docx' };
      await analyzeDocument(picked);
      expect(api.analyzeDocument).toHaveBeenCalledWith(picked, false);
    } finally {
      window.localStorage.removeItem('sberact.llmHints.enabled');
    }
  });

  it('generateDocument проксирует запрос и возвращает результат', async () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    const req = { template_type: 'rtk_single_obligation', data: {} };
    const res = await generateDocument(req);
    expect(api.generateDocument).toHaveBeenCalledWith(req);
    expect(res).toEqual({ success: true, document_id: 'x' });
  });

  it('downloadAllDocuments проксирует данные', async () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    await downloadAllDocuments({ document_ids: '1,2', download_path: '' });
    expect(api.downloadAllDocuments).toHaveBeenCalledWith({
      document_ids: '1,2',
      download_path: '',
    });
  });

  it('без моста Electron обёртки уходят в webApi (браузер-режим)', () => {
    // getApi() отдаёт webApi, поэтому синхронного throw больше нет.
    expect(getApi()).toBe(webApi);
    const p = analyzeDocument(new File(['x'], 'a.docx'));
    expect(p).toBeInstanceOf(Promise);
    p.catch(() => {}); // подавляем отклонение (fetch недоступен в jsdom)
  });

  it('мост перекрывает общую реализацию, остальное берётся из неё', () => {
    const api = makeApi();
    (window as any).electronAPI = api;

    const merged = getApi();
    // Десктопное — из моста: диалоги и сохранение умеет только он.
    expect(merged.selectFile).toBe(api.selectFile);
    expect(merged.downloadDocument).toBe(api.downloadDocument);
    // Чего в мосте нет, тем занимается webApi: HTTP живёт в одном месте.
    expect(merged.convertHealth).toBe(webApi.convertHealth);
    expect(merged.llmWarmup).toBe(webApi.llmWarmup);
  });

  it('склейка не пересобирается на каждый вызов, пока мост тот же', () => {
    (window as any).electronAPI = makeApi();
    expect(getApi()).toBe(getApi());
  });
});

describe('toggleDevTools', () => {
  it('вызывает electronAPI.toggleDevTools когда доступен', () => {
    const api = makeApi();
    (window as any).electronAPI = api;
    toggleDevTools();
    expect(api.toggleDevTools).toHaveBeenCalled();
  });

  it('фолбэк на window.openDevTools', () => {
    const openDevTools = vi.fn();
    (window as any).openDevTools = openDevTools;
    toggleDevTools();
    expect(openDevTools).toHaveBeenCalled();
  });

  it('недоступность консоли уходит в журнал, а не в console', () => {
    toggleDevTools();
    const entry = diagnosticEntries().at(-1)!;
    expect(entry.level).toBe('warning');
    expect(entry.operation).toBe('Открытие DevTools');
  });
});
