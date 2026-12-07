import type { Mock } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DocumentUpload from '../DocumentUpload';
import { analyzeDocument } from '@entities/document';
import { hasElectronAPI, selectFile } from '@shared/desktop';
import { AppError, networkError, OFFLINE_TEXT } from '@shared/api';

vi.mock('@entities/document/api', () => ({
  analyzeDocument: vi.fn(),
}));
vi.mock('@entities/llm-check/api', () => ({
  llmWarmup: vi.fn(),
}));
vi.mock('@entities/converter/api', () => ({
  converterStart: vi.fn(),
}));
vi.mock('@shared/desktop/desktop', () => ({
  selectFile: vi.fn(),
  hasElectronAPI: vi.fn(() => false),
  getElectronAPI: vi.fn(),
}));

// Сценарии отказа §U 3.3: у каждого — понятный текст, возможность повторить и
// никакого вечного спиннера. Проверяется по экрану, а не по внутренним полям.

const mockedAnalyze = analyzeDocument as unknown as Mock;
const mockedSelect = selectFile as unknown as Mock;
const mockedHasApi = hasElectronAPI as unknown as Mock;

const docx = (name = 'заявление.docx') =>
  new File(['содержимое'], name, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

/** Бросить файл в дропзону: обычный путь юриста. */
const drop = (container: HTMLElement, file: File) => {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.drop(input, { dataTransfer: { files: [file], types: ['Files'] } });
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedHasApi.mockReturnValue(false);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('отказы на шаге загрузки', () => {
  it('бэкенд не поднялся: внятный текст вместо «Failed to fetch» и кнопка «Повторить»', async () => {
    mockedAnalyze.mockRejectedValue(networkError(new TypeError('Failed to fetch')));
    const { container } = render(<DocumentUpload onDocumentUploaded={() => {}} />);

    drop(container, docx());

    expect(await screen.findByText(OFFLINE_TEXT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    // Спиннер не остался: экран вернулся в рабочее состояние.
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('«Повторить» запускает тот же файл заново и уводит дальше при успехе', async () => {
    mockedAnalyze
      .mockRejectedValueOnce(networkError(new TypeError('Failed to fetch')))
      .mockResolvedValueOnce({ success: true, data: { debtorName: 'Иванов' } });
    const onUploaded = vi.fn();
    const { container } = render(<DocumentUpload onDocumentUploaded={onUploaded} />);

    drop(container, docx());
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));

    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
    expect(mockedAnalyze).toHaveBeenCalledTimes(2);
  });

  it('бэкенд умер посреди разбора: отказ 500 показывается подписью операции', async () => {
    mockedAnalyze.mockRejectedValue(
      new AppError({
        kind: 'backend',
        userMessage: 'Не удалось проанализировать документ.',
        status: 500,
        detail: 'Internal Server Error',
      }),
    );
    const { container } = render(<DocumentUpload onDocumentUploaded={() => {}} />);

    drop(container, docx());

    expect(await screen.findByText('Не удалось проанализировать документ.')).toBeInTheDocument();
    expect(screen.queryByText(/Internal Server Error/)).toBeNull();
  });

  it('битый .docx: отказ разбора приходит ответом success:false и тоже показывается', async () => {
    mockedAnalyze.mockResolvedValue({
      success: false,
      error: 'Файл не является документом Word или повреждён.',
    });
    const { container } = render(<DocumentUpload onDocumentUploaded={() => {}} />);

    drop(container, docx('битый.docx'));

    expect(
      await screen.findByText('Файл не является документом Word или повреждён.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('чужой формат отклоняется до сети: разбор не вызывается', async () => {
    const { container } = render(<DocumentUpload onDocumentUploaded={() => {}} />);

    drop(container, new File(['x'], 'скан.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByText(/Поддерживаются только файлы формата/)).toBeInTheDocument();
    expect(mockedAnalyze).not.toHaveBeenCalled();
  });

  it('отмена диалога выбора файла — не ошибка: экран остаётся чистым', async () => {
    mockedHasApi.mockReturnValue(true);
    mockedSelect.mockResolvedValue(null);
    render(<DocumentUpload onDocumentUploaded={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));

    await waitFor(() => expect(mockedSelect).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockedAnalyze).not.toHaveBeenCalled();
  });

  it('нет прав на чтение выбранного файла: сообщение про доступ, а не код ошибки', async () => {
    mockedHasApi.mockReturnValue(true);
    mockedSelect.mockRejectedValue(new Error('EACCES: permission denied, open "заявление.docx"'));
    render(<DocumentUpload onDocumentUploaded={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));

    expect(await screen.findByText('Нет доступа к файлу или папке.')).toBeInTheDocument();
    expect(screen.queryByText(/EACCES/)).toBeNull();
  });
});
