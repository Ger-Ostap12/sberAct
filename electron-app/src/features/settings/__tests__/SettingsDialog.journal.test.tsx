import type { MockedFunction } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SettingsDialog from '../SettingsDialog';
import * as api from '../../../services/electronApi';

vi.mock('../../../services/electronApi');
vi.mock('../ConverterSettings', () => ({ default: () => null }));
const mockedJournal = api.journalText as MockedFunction<typeof api.journalText>;

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom не умеет ни Blob-ссылки, ни сохранение файла.
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:1';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
});

describe('Настройки — выгрузка журнала правок', () => {
  it('отдаёт текст журнала файлом', async () => {
    mockedJournal.mockResolvedValue('время\tполе\n2026-11-30\tcourtName\n');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    render(<SettingsDialog open onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выгрузить журнал правок' }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    click.mockRestore();
  });

  it('пустой журнал — честное сообщение, а не пустой файл', async () => {
    mockedJournal.mockResolvedValue('');
    render(<SettingsDialog open onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выгрузить журнал правок' }));

    expect(await screen.findByText(/Журнал пока пуст/)).toBeInTheDocument();
  });

  it('отказ бэкенда не роняет настройки', async () => {
    mockedJournal.mockRejectedValue(new Error('503'));
    render(<SettingsDialog open onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Выгрузить журнал правок' }));

    expect(await screen.findByText(/Не удалось прочитать журнал/)).toBeInTheDocument();
  });

  it('рядом с кнопкой сказано, что файл локальный и с персональными данными', () => {
    mockedJournal.mockResolvedValue('');
    render(<SettingsDialog open onClose={vi.fn()} />);
    expect(screen.getByText(/никуда не отправляется/)).toBeInTheDocument();
  });
});
