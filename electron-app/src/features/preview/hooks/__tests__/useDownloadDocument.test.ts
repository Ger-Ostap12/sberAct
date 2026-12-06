import type { MockedFunction } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDownloadDocument } from '../useDownloadDocument';
import * as api from '../../../../services/electronApi';

vi.mock('../../../../services/electronApi');
const mockedOne = api.downloadDocument as MockedFunction<typeof api.downloadDocument>;
const mockedAll = api.downloadAllDocuments as MockedFunction<typeof api.downloadAllDocuments>;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.clearAllMocks());

describe('useDownloadDocument', () => {
  it('пакет: зовёт downloadAllDocuments и показывает путь сохранения', async () => {
    mockedAll.mockResolvedValue({ success: true, filePath: 'C:/downloads' });
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentIds: ['a', 'b'] });
    });

    expect(mockedAll).toHaveBeenCalledWith({ document_ids: 'a,b', download_path: '' });
    expect(result.current.downloadMessage).toEqual({
      type: 'success',
      text: 'Документы успешно сохранены в: C:/downloads',
    });
  });

  it('один документ: зовёт downloadDocument', async () => {
    mockedOne.mockResolvedValue({ success: true, filePath: 'C:/act.docx' });
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentId: 'doc1' });
    });

    expect(mockedOne).toHaveBeenCalledWith('doc1');
    expect(result.current.downloadMessage?.type).toBe('success');
  });

  it('нет документов → сообщение об ошибке', async () => {
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true });
    });

    expect(result.current.downloadMessage).toEqual({
      type: 'error',
      text: 'Нет доступных документов для скачивания',
    });
  });

  it('backend вернул success:false → ошибка из error', async () => {
    mockedAll.mockResolvedValue({ success: false, error: 'Папка недоступна для записи.' });
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentIds: ['a'] });
    });

    expect(result.current.downloadMessage).toEqual({
      type: 'error',
      text: 'Папка недоступна для записи.',
    });
  });

  it('технический текст от бэкенда юристу не показывается', async () => {
    mockedAll.mockResolvedValue({ success: false, error: 'disk full' });
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentIds: ['a'] });
    });

    expect(result.current.downloadMessage?.text).toBe('Не удалось сохранить документ.');
  });
});

describe('отказы сохранения (§U 3.3)', () => {
  it('нет прав на запись: сообщение про доступ вместо кода ошибки', async () => {
    mockedOne.mockRejectedValue(new Error('EACCES: permission denied, open "C:/act.docx"'));
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentId: 'doc1' });
    });

    expect(result.current.downloadMessage).toEqual({
      type: 'error',
      text: 'Нет доступа к файлу или папке.',
    });
  });

  it('нет места на диске: своё сообщение', async () => {
    mockedOne.mockRejectedValue(new Error('ENOSPC: no space left on device'));
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentId: 'doc1' });
    });

    expect(result.current.downloadMessage?.text).toBe('Недостаточно свободного места на диске.');
  });

  it('отмена диалога сохранения доезжает как есть, без выдуманной причины', async () => {
    mockedOne.mockResolvedValue({ success: false, error: 'Сохранение отменено пользователем' });
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentId: 'doc1' });
    });

    expect(result.current.downloadMessage?.text).toBe('Сохранение отменено пользователем');
  });

  it('спиннер снимается в любом случае', async () => {
    mockedOne.mockRejectedValue(new Error('EACCES: permission denied'));
    const { result } = renderHook(() => useDownloadDocument());

    await act(async () => {
      await result.current.download({ success: true, documentId: 'doc1' });
    });

    expect(result.current.isDownloading).toBe(false);
  });
});
