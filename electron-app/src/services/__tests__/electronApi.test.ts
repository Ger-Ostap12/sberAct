import {
  getElectronAPI,
  getApi,
  hasElectronAPI,
  analyzeDocument,
  generateDocument,
  downloadAllDocuments,
  toggleDevTools,
} from '../electronApi';
import { webApi } from '../webApi';

const makeApi = () => ({
  isReady: jest.fn(() => true),
  selectFile: jest.fn(),
  saveFile: jest.fn(),
  readFile: jest.fn(),
  analyzeDocument: jest.fn(async () => ({ success: true }) as any),
  generateDocument: jest.fn(async () => ({ success: true, document_id: 'x' })),
  getTemplates: jest.fn(),
  getBanks: jest.fn(async () => []),
  downloadDocument: jest.fn(async () => ({ success: true })),
  downloadAllDocuments: jest.fn(async () => ({ success: true, filePath: '/tmp/a' })),
  getDownloadPaths: jest.fn(),
  getExtractedData: jest.fn(),
  toggleDevTools: jest.fn(),
});

afterEach(() => {
  delete (window as any).electronAPI;
  delete (window as any).openDevTools;
  jest.restoreAllMocks();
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
    expect(() => getElectronAPI()).toThrow(/Electron API не доступен/);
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
    const openDevTools = jest.fn();
    (window as any).openDevTools = openDevTools;
    toggleDevTools();
    expect(openDevTools).toHaveBeenCalled();
  });

  it('warn когда ничего не доступно', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    toggleDevTools();
    expect(warn).toHaveBeenCalled();
  });
});
