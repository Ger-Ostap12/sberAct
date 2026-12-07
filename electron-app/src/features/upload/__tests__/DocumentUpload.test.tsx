import type { Mock } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DocumentUpload from '../DocumentUpload';
import { analyzeDocument } from '@entities/document';
import { converterStart } from '@entities/converter';
import { getElectronAPI, hasElectronAPI, selectFile } from '@shared/desktop';

vi.mock('@entities/document/api', () => ({
  analyzeDocument: vi.fn(),
}));
// Прогрев LLM экран зовёт при выборе файла: без подмены вызов падал раньше
// маршрутизации PDF, и тест проверял не то, что заявлено в названии.
vi.mock('@entities/llm-check/api', () => ({
  llmWarmup: vi.fn(),
}));
vi.mock('@entities/converter/api', () => ({
  converterStart: vi.fn(),
}));
vi.mock('@shared/desktop/desktop', () => ({
  selectFile: vi.fn(),
  // Режим задаётся в тесте: браузерная ветка и десктопная ведут себя по-разному.
  hasElectronAPI: vi.fn(() => false),
  getElectronAPI: vi.fn(),
}));

// Кнопка «Выбрать файл»: в браузере нет моста Electron (selectFile всегда null),
// поэтому она должна открывать системный выбор через input дропзоны — раньше
// молча ничего не делала («не кликабельная», багрепорт Андрея).

describe('DocumentUpload — кнопка «Выбрать файл»', () => {
  it('в браузерном режиме клик открывает file input дропзоны', () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    render(<DocumentUpload onDocumentUploaded={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));
    expect(clickSpy).toHaveBeenCalled();
    clickSpy.mockRestore();
  });

  it('кнопка активна и подписана', () => {
    render(<DocumentUpload onDocumentUploaded={() => {}} />);
    expect(screen.getByRole('button', { name: 'Выбрать файл' })).toBeEnabled();
  });
});

// Диалог Electron отдаёт не путь, а идентификатор выбранного файла: читать
// произвольные файлы окно больше не может (§U блок 1.1).
describe('DocumentUpload — выбор файла в Electron идёт по идентификатору', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (hasElectronAPI as Mock).mockReturnValue(true);
  });

  it('PDF: байты запрашиваются по идентификатору, путь не используется', async () => {
    const picked = { id: 'f1', name: 'скан.pdf' };
    (selectFile as Mock).mockResolvedValue(picked);
    const readFile = vi.fn().mockResolvedValue(new Uint8Array([1, 2]));
    (getElectronAPI as Mock).mockReturnValue({ readFile });
    const onPdfSelected = vi.fn();

    render(<DocumentUpload onDocumentUploaded={() => {}} onPdfSelected={onPdfSelected} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));

    await waitFor(() => expect(onPdfSelected).toHaveBeenCalled());
    expect(readFile).toHaveBeenCalledWith(picked);
    expect((onPdfSelected as Mock).mock.calls[0]![0].name).toBe('скан.pdf');
    expect(analyzeDocument).not.toHaveBeenCalled();
  });

  it('DOCX: на разбор уходит идентификатор, в карточке остаётся только имя', async () => {
    const picked = { id: 'f2', name: 'заявление.docx' };
    (selectFile as Mock).mockResolvedValue(picked);
    (analyzeDocument as Mock).mockResolvedValue({ success: true, data: {} });
    const onDocumentUploaded = vi.fn();

    render(<DocumentUpload onDocumentUploaded={onDocumentUploaded} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));

    await waitFor(() => expect(onDocumentUploaded).toHaveBeenCalled());
    expect(analyzeDocument).toHaveBeenCalledWith(picked);
    expect(onDocumentUploaded.mock.calls[0]![0]).toMatchObject({
      fileName: 'заявление.docx',
      filePath: 'заявление.docx',
    });
  });

  it('отказ main на незнакомый файл показывается юристу', async () => {
    (selectFile as Mock).mockResolvedValue({ id: 'нет', name: 'скан.pdf' });
    const readFile = vi
      .fn()
      .mockRejectedValue(new Error('Файл не выбран в приложении: выберите его заново.'));
    (getElectronAPI as Mock).mockReturnValue({ readFile });

    render(<DocumentUpload onDocumentUploaded={() => {}} onPdfSelected={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));

    expect(await screen.findByText(/Файл не выбран в приложении/)).toBeInTheDocument();
  });
});

describe('DocumentUpload — маршрутизация PDF на convert-шаг', () => {
  function dropFile(container: HTMLElement, file: File) {
    // Файл через input дропзоны (штатный onDrop-путь react-dropzone)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // CRA resetMocks сбрасывает реализации между тестами — задаём здесь
    (converterStart as Mock).mockResolvedValue({ ok: true });
  });

  it('.pdf уходит в onPdfSelected БЕЗ прогрева конвертера, анализ не вызывается', async () => {
    const onPdfSelected = vi.fn();
    const { container } = render(
      <DocumentUpload onDocumentUploaded={() => {}} onPdfSelected={onPdfSelected} />,
    );

    const pdf = new File([new Uint8Array([1])], 'скан.pdf', { type: 'application/pdf' });
    dropFile(container, pdf);

    await waitFor(() => expect(onPdfSelected).toHaveBeenCalled());
    expect((onPdfSelected as Mock).mock.calls[0]![0].name).toBe('скан.pdf');
    // Прогрев убран: старт конвертера — забота ConvertScreen. Дублирующий вызов
    // отсюда плодил гонку на бэкенде и глушил ошибку старта.
    expect(converterStart).not.toHaveBeenCalled();
    expect(analyzeDocument).not.toHaveBeenCalled();
  });

  it('.docx идёт прежним путём анализа даже при переданном onPdfSelected', async () => {
    (analyzeDocument as Mock).mockResolvedValue({ success: true, data: {} });
    const onPdfSelected = vi.fn();
    const onDocumentUploaded = vi.fn();
    const { container } = render(
      <DocumentUpload onDocumentUploaded={onDocumentUploaded} onPdfSelected={onPdfSelected} />,
    );

    const docx = new File([new Uint8Array([80, 75])], 'заявление.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    dropFile(container, docx);

    await waitFor(() => expect(onDocumentUploaded).toHaveBeenCalled());
    expect(analyzeDocument).toHaveBeenCalled();
    expect(onPdfSelected).not.toHaveBeenCalled();
  });
});
