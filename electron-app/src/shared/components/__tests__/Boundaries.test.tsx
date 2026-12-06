import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DiagnosticsBoundary from '../DiagnosticsBoundary';
import SectionBoundary from '../SectionBoundary';

// Падение секции формы не должно уносить остальные: именно это проверяется
// здесь, потому что снапшоты разметки о таком ничего не говорят.

function Boom(): React.ReactElement {
  throw new Error('разметка секции сломалась');
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe('SectionBoundary', () => {
  it('падает только своя секция, соседние остаются рабочими', () => {
    const onClick = vi.fn();
    render(
      <>
        <SectionBoundary name="Финансы">
          <Boom />
        </SectionBoundary>
        <SectionBoundary name="Суд">
          <button onClick={onClick}>Поле суда</button>
        </SectionBoundary>
      </>,
    );

    expect(screen.getByText(/Раздел «Финансы» не отобразился/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Поле суда' }));
    expect(onClick).toHaveBeenCalled();
  });

  it('не предлагает перезагрузку окна: упала одна секция', () => {
    render(
      <SectionBoundary name="Залог">
        <Boom />
      </SectionBoundary>,
    );
    expect(screen.queryByRole('button', { name: 'Перезагрузить приложение' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Сохранить отчёт' })).toBeInTheDocument();
  });

  it('здоровая секция ничего не добавляет в разметку', () => {
    const { container } = render(
      <SectionBoundary name="Суд">
        <span>поле</span>
      </SectionBoundary>,
    );
    expect(container.innerHTML).toBe('<span>поле</span>');
  });
});

describe('DiagnosticsBoundary — экран отказа окна', () => {
  it('даёт возврат к загрузке и сохранение отчёта', async () => {
    const onReset = vi.fn();
    const save = vi.fn(async () => ({ saved: true }));
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      diagnosticsSave: save,
      getAppVersion: async () => '2.1.5',
    };

    render(
      <DiagnosticsBoundary onReset={onReset}>
        <Boom />
      </DiagnosticsBoundary>,
    );

    expect(screen.getByText('Что-то пошло не так.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к загрузке' }));
    expect(onReset).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить отчёт' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(await screen.findByText('Отчёт сохранён.')).toBeInTheDocument();
  });

  it('отказ сохранения отчёта не ломает сам экран отказа', async () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      diagnosticsSave: async () => ({ saved: false, error: 'Нет доступа к папке.' }),
      getAppVersion: async () => '2.1.5',
    };

    render(
      <DiagnosticsBoundary>
        <Boom />
      </DiagnosticsBoundary>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить отчёт' }));
    expect(await screen.findByText('Не удалось сохранить отчёт.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Перезагрузить приложение' })).toBeInTheDocument();
  });
});
