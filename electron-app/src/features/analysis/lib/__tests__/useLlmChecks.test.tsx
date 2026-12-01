import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { useLlmChecks } from '../useLlmChecks';
import { FieldQuality } from '../../../../types';

const mockStatus = jest.fn();
const mockCancel = jest.fn();
jest.mock('../../../../services/electronApi', () => ({
  llmChecksStatus: (...a: unknown[]) => mockStatus(...a),
  llmChecksCancel: (...a: unknown[]) => mockCancel(...a),
}));

const подтверждение = (field: string) => ({
  field,
  index: 2,
  value: '49 962,03',
  parsed: '49 962,03',
  verdict: 'confirmed' as const,
  logprob: -0.01,
  issue: null,
  quality: {
    field,
    level: 'high' as const,
    reasons: ['значение подтверждено независимой проверкой'],
    source: 'llm-check' as const,
  },
  fill: null,
});

const расхождение = (field: string) => ({
  field,
  index: 1,
  value: '75 445,80',
  parsed: '49 962,03',
  verdict: 'different' as const,
  logprob: -0.01,
  issue: {
    field,
    reason: 'независимая проверка указала другое значение: 75 445,80',
    value: '49 962,03',
    cleared: false,
  },
  quality: null,
  fill: null,
});

const подстановка = (field: string) => ({
  field,
  index: 1,
  value: '2 743,00 руб',
  parsed: '',
  verdict: 'filled' as const,
  logprob: -0.01,
  issue: null,
  quality: {
    field,
    level: 'high' as const,
    reasons: ['пустое поле заполнено проверкой: сумма сошлась с итогом'],
    source: 'llm-check' as const,
  },
  fill: {
    field,
    value: '2 743,00',
    reason: 'пустое поле заполнено проверкой: сумма сошлась с итогом',
  },
});

const состояние = (results: unknown[], status = 'done') => ({
  job_id: 'j1',
  status,
  checksDone: results.length,
  checksTotal: results.length,
  results,
});

interface ProbeProps {
  jobId?: string;
  base?: Record<string, FieldQuality>;
}

const Probe: React.FC<ProbeProps> = ({ jobId, base }) => {
  const checks = useLlmChecks(jobId, base);
  return (
    <div>
      <div data-testid="issues">{checks.issues.map((i) => i.reason).join('|')}</div>
      <div data-testid="level">{checks.quality?.principalDebt?.level || '-'}</div>
      <div data-testid="reasons">{(checks.quality?.principalDebt?.reasons || []).join('|')}</div>
      <div data-testid="running">{checks.running ? 'идёт' : 'нет'}</div>
      <div data-testid="done">{checks.checksDone}</div>
      <div data-testid="fills">{checks.fills.map((f) => `${f.field}=${f.value}`).join('|')}</div>
    </div>
  );
};

beforeEach(() => {
  jest.useFakeTimers();
  mockStatus.mockReset();
  mockCancel.mockReset();
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

const тик = async () => {
  await waitFor(() => expect(true).toBe(true));
  jest.advanceTimersByTime(2000);
};

describe('useLlmChecks', () => {
  it('без номера задачи сеть не трогается', async () => {
    render(<Probe />);
    await тик();
    expect(mockStatus).not.toHaveBeenCalled();
    expect(screen.getByTestId('running')).toHaveTextContent('нет');
  });

  it('расхождение становится пометкой с двумя значениями', async () => {
    mockStatus.mockResolvedValue(состояние([расхождение('principalDebt')]));
    render(<Probe jobId="j1" />);
    await тик();
    await waitFor(() =>
      expect(screen.getByTestId('issues')).toHaveTextContent(
        'независимая проверка указала другое значение: 75 445,80',
      ),
    );
  });

  it('расхождение красит поле рамкой со своим поводом (7.12)', async () => {
    mockStatus.mockResolvedValue(состояние([расхождение('principalDebt')]));
    render(<Probe jobId="j1" />);
    await тик();
    // Повод проверки отличается от претензии контракта — это видно в тултипе.
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('low'));
    expect(screen.getByTestId('reasons')).toHaveTextContent(
      'независимая проверка указала другое значение',
    );
  });

  it('совпадение поднимает medium до high и дописывает причину', async () => {
    mockStatus.mockResolvedValue(состояние([подтверждение('principalDebt')]));
    const base = { principalDebt: { level: 'medium' as const, reasons: ['извлечено паттерном'] } };
    render(<Probe jobId="j1" base={base} />);
    await тик();
    await waitFor(() => expect(screen.getByTestId('level')).toHaveTextContent('high'));
    expect(screen.getByTestId('reasons')).toHaveTextContent('извлечено паттерном');
    expect(screen.getByTestId('reasons')).toHaveTextContent('подтверждено независимой проверкой');
  });

  it('претензия контракта остаётся низкой: согласие модели её не отменяет', async () => {
    mockStatus.mockResolvedValue(состояние([подтверждение('principalDebt')]));
    const base = {
      principalDebt: {
        level: 'low' as const,
        reasons: ['контрольная сумма не сошлась'],
        cleared: false,
      },
    };
    render(<Probe jobId="j1" base={base} />);
    await тик();
    await waitFor(() => expect(screen.getByTestId('done')).toHaveTextContent('1'));
    expect(screen.getByTestId('level')).toHaveTextContent('low');
  });

  it('подстановка в пустое поле доезжает до формы', async () => {
    mockStatus.mockResolvedValue(состояние([подстановка('forfeit')]));
    render(<Probe jobId="j1" />);
    await тик();
    await waitFor(() => expect(screen.getByTestId('fills')).toHaveTextContent('forfeit=2 743,00'));
    expect(screen.getByTestId('issues')).toHaveTextContent('');
  });

  it('молчание слоя не даёт ни пометки, ни доверия', async () => {
    const молчание = {
      field: 'principalDebt',
      index: null,
      value: null,
      parsed: '1,00',
      verdict: 'silent' as const,
      logprob: null,
      issue: null,
      quality: null,
      fill: null,
    };
    mockStatus.mockResolvedValue(состояние([молчание]));
    render(<Probe jobId="j1" />);
    await тик();
    await waitFor(() => expect(screen.getByTestId('done')).toHaveTextContent('1'));
    expect(screen.getByTestId('issues')).toHaveTextContent('');
    expect(screen.getByTestId('level')).toHaveTextContent('-');
  });

  it('законченная задача останавливает опрос', async () => {
    mockStatus.mockResolvedValue(состояние([подтверждение('principalDebt')], 'done'));
    render(<Probe jobId="j1" />);
    await тик();
    await waitFor(() => expect(screen.getByTestId('running')).toHaveTextContent('нет'));
    const было = mockStatus.mock.calls.length;
    jest.advanceTimersByTime(6000);
    expect(mockStatus.mock.calls.length).toBe(было);
  });

  it('упавший опрос гасится после трёх неудач, а не крутится вечно', async () => {
    mockStatus.mockRejectedValue(new Error('сайдкар не поднялся'));
    render(<Probe jobId="j1" />);
    for (let i = 0; i < 4; i += 1) {
      await тик();
    }
    await waitFor(() => expect(screen.getByTestId('running')).toHaveTextContent('нет'));
    expect(mockStatus.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('уход с формы отменяет задачу: она держит железо', async () => {
    mockStatus.mockResolvedValue(состояние([], 'running'));
    const { unmount } = render(<Probe jobId="j1" />);
    await тик();
    unmount();
    expect(mockCancel).toHaveBeenCalledWith('j1');
  });
});
