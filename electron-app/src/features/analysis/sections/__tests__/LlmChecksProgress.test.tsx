import React from 'react';
import { render, screen } from '@testing-library/react';
import LlmChecksProgress from '../LlmChecksProgress';
import { LlmChecksValue } from '@features/analysis/lib/LlmChecksContext';

let mockValue: LlmChecksValue;
vi.mock('../../lib/LlmChecksContext', () => ({
  useLlmChecksContext: () => mockValue,
}));

const значение = (over: Partial<LlmChecksValue> = {}): LlmChecksValue => ({
  running: true,
  checksDone: 2,
  checksTotal: 5,
  current: 'debtors[0].address',
  resultFor: () => undefined,
  apply: vi.fn(),
  dismiss: vi.fn(),
  noteShown: vi.fn(),
  ...over,
});

describe('LlmChecksProgress — видно, что проверка идёт', () => {
  it('показывает счёт и имя поля, которое считается сейчас', () => {
    mockValue = значение();
    render(<LlmChecksProgress />);
    expect(screen.getByText(/2 из 5/)).toBeInTheDocument();
    // Имя поля человеческое, а не ключ формы: «debtors[0].address» юристу
    // ничего не говорит.
    expect(screen.getByText(/Адрес должника/)).toBeInTheDocument();
  });

  it('проверка не идёт — строки нет', () => {
    mockValue = значение({ running: false });
    const { container } = render(<LlmChecksProgress />);
    expect(container).toBeEmptyDOMElement();
  });

  it('задач нет — строки нет: пустой прогресс хуже отсутствия', () => {
    mockValue = значение({ checksTotal: 0, checksDone: 0 });
    const { container } = render(<LlmChecksProgress />);
    expect(container).toBeEmptyDOMElement();
  });

  it('поле не названо — счёт всё равно виден', () => {
    mockValue = значение({ current: null });
    render(<LlmChecksProgress />);
    expect(screen.getByText(/2 из 5/)).toBeInTheDocument();
  });
});
