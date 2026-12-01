import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import LlmCheckBanner from '../LlmCheckBanner';
import { LlmChecksValue } from '../../../features/analysis/lib/LlmChecksContext';
import { LlmCheckResult } from '../../../services/electronApi';

// Контекст подменяем целиком: проверяем поведение баннера, а не сеть.
let mockValue: LlmChecksValue;
jest.mock('../../../features/analysis/lib/LlmChecksContext', () => ({
  useLlmChecksContext: () => mockValue,
}));

const РАСХОЖДЕНИЕ: LlmCheckResult = {
  field: 'debtors[0].name',
  index: 2,
  value: 'Петров Пётр Петрович',
  parsed: 'Иванов Иван Иванович',
  verdict: 'different',
  logprob: -0.01,
  issue: {
    field: 'debtors[0].name',
    reason: 'независимая проверка указала другое значение: Петров Пётр Петрович',
    value: 'Иванов Иван Иванович',
    cleared: false,
  },
  quality: null,
  fill: null,
  quotes: {
    parsed: '…Должник: Иванов Иван Иванович, 12.05.1980 г.р., ИНН…',
    model: '…в лице Петрова Петра Петровича, действующего…',
  },
  arithmetic: null,
};

const значение = (over: Partial<LlmChecksValue> = {}, result?: LlmCheckResult): LlmChecksValue => ({
  running: false,
  checksDone: 0,
  checksTotal: 0,
  current: null,
  resultFor: () => result,
  apply: jest.fn(),
  dismiss: jest.fn(),
  noteShown: jest.fn(),
  ...over,
});

describe('LlmCheckBanner — выбор из двух с цитатами', () => {
  it('без расхождения молчит: согласие не повод тревожить юриста', () => {
    mockValue = значение();
    const { container } = render(<LlmCheckBanner field="debtors[0].name" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('коротко показывает найденное значение, цитаты — по запросу', () => {
    mockValue = значение({}, РАСХОЖДЕНИЕ);
    render(<LlmCheckBanner field="debtors[0].name" />);
    // В колонке шириной в поле подсказка должна занимать одну-две строки,
    // поэтому цитаты спрятаны, пока юрист их не попросит.
    expect(screen.getByText(/Петров Пётр Петрович/)).toBeInTheDocument();
    expect(screen.queryByText(/12\.05\.1980/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Цитаты' }));
    expect(screen.getByText(/12\.05\.1980/)).toBeInTheDocument();
    expect(screen.getByText(/действующего/)).toBeInTheDocument();
  });

  it('ничего не предотмечено: значение меняет только нажатие «Подставить»', () => {
    const apply = jest.fn();
    mockValue = значение({ apply }, РАСХОЖДЕНИЕ);
    render(<LlmCheckBanner field="debtors[0].name" />);
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Подставить' }));
    expect(apply).toHaveBeenCalledWith('debtors[0].name', 'Петров Пётр Петрович');
  });

  it('Enter подстановку НЕ делает: случайное нажатие не меняет ФИО', () => {
    const apply = jest.fn();
    mockValue = значение({ apply }, РАСХОЖДЕНИЕ);
    render(<LlmCheckBanner field="debtors[0].name" />);
    const кнопка = screen.getByRole('button', { name: 'Подставить' });
    expect(кнопка).toHaveAttribute('type', 'button');
    fireEvent.keyDown(кнопка, { key: 'Enter', code: 'Enter' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('«Оставить своё» закрывает расхождение без правки значения', () => {
    const dismiss = jest.fn();
    const apply = jest.fn();
    mockValue = значение({ dismiss, apply }, РАСХОЖДЕНИЕ);
    render(<LlmCheckBanner field="debtors[0].name" />);
    fireEvent.click(screen.getByRole('button', { name: 'Оставить своё' }));
    expect(dismiss).toHaveBeenCalledWith('debtors[0].name');
    expect(apply).not.toHaveBeenCalled();
  });

  it('у сумм показывает довод арифметики — выбор перестаёт быть вкусовым', () => {
    mockValue = значение(
      {},
      {
        ...РАСХОЖДЕНИЕ,
        field: 'principalDebt',
        parsed: '49 962,03',
        value: '75 445,80 руб',
        quotes: { parsed: '…49 962,03 руб. – основной долг…', model: '' },
        arithmetic: { parsed: true, model: false },
      },
    );
    render(<LlmCheckBanner field="principalDebt" />);
    expect(screen.getByText(/с вашим значением сумма сходится с итогом/)).toBeInTheDocument();
  });

  it('арифметика молчит, когда не различает значения', () => {
    mockValue = значение(
      {},
      {
        ...РАСХОЖДЕНИЕ,
        field: 'principalDebt',
        arithmetic: { parsed: false, model: false },
      },
    );
    render(<LlmCheckBanner field="principalDebt" />);
    expect(screen.queryByText(/сумма сходится с итогом/)).not.toBeInTheDocument();
  });

  it('совпадение показывает тихую отметку, а не баннер', () => {
    mockValue = значение({}, { ...РАСХОЖДЕНИЕ, verdict: 'confirmed' });
    render(<LlmCheckBanner field="debtors[0].name" />);
    expect(screen.getByTestId('llm-check-confirmed')).toBeInTheDocument();
    expect(screen.queryByTestId('llm-check-banner')).not.toBeInTheDocument();
    // Кнопок у отметки нет: подтверждать нечего, решать нечего.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('отметка подтверждения не пишется в журнал как пометка', () => {
    const noteShown = jest.fn();
    mockValue = значение({ noteShown }, { ...РАСХОЖДЕНИЕ, verdict: 'confirmed' });
    render(<LlmCheckBanner field="debtors[0].name" />);
    expect(noteShown).not.toHaveBeenCalled();
  });

  it('молчание и «сомнительно» не показываются у поля', () => {
    mockValue = значение({}, { ...РАСХОЖДЕНИЕ, verdict: 'silent' });
    const { container } = render(<LlmCheckBanner field="debtors[0].name" />);
    expect(container).toBeEmptyDOMElement();
  });
});
