import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { CARD_CHECKED_FIELDS, LlmHintsProvider, useLlmHints } from '../LlmHintsContext';

const mockStart = jest.fn();
const mockStatus = jest.fn();
jest.mock('../../../../services/electronApi', () => ({
  llmHintsStart: (...a: unknown[]) => mockStart(...a),
  llmHintsStatus: (...a: unknown[]) => mockStatus(...a),
  llmHintsCancel: jest.fn(),
}));

let mockEnabled = true;
jest.mock('../../../settings/settingsStore', () => ({
  isLlmHintsEnabled: () => mockEnabled,
}));

const Probe: React.FC = () => {
  const { running } = useLlmHints();
  return <div data-testid="probe">{running ? 'идёт' : 'нет'}</div>;
};

const renderWith = (props: Partial<React.ComponentProps<typeof LlmHintsProvider>> = {}) =>
  render(
    <LlmHintsProvider rawText="текст заявления" regexValues={{}} enabled {...props}>
      <Probe />
    </LlmHintsProvider>,
  );

const Подсказки: React.FC = () => {
  const { hintFor } = useLlmHints();
  return (
    <div>
      <div data-testid="карточка">{hintFor('debtors[0].name')?.llmValue ?? 'молчит'}</div>
      <div data-testid="прочее">{hintFor('debtors[0].inn')?.llmValue ?? 'молчит'}</div>
    </div>
  );
};

describe('LlmHintsProvider — поля, перешедшие на карточки (7.11)', () => {
  beforeEach(() => {
    mockStart.mockReset();
    mockStart.mockResolvedValue({ job_id: 'x' });
    mockStatus.mockReset();
    mockEnabled = true;
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('на поле слоя проверки этот слой молчит, на остальных говорит', async () => {
    // Два слоя идут параллельно до замены, но пометка на поле должна быть
    // одна — та, что получена выбором из кандидатов документа.
    expect(CARD_CHECKED_FIELDS.has('debtors[0].name')).toBe(true);
    mockStatus.mockResolvedValue({
      job_id: 'x',
      status: 'done',
      blocksDone: 1,
      blocksTotal: 1,
      hints: [
        {
          field: 'debtors[0].name',
          label: 'Должник',
          block: 'debtors',
          regexValue: 'Иванов',
          llmValue: 'Иванов Иван Иванович',
        },
        {
          field: 'debtors[0].inn',
          label: 'ИНН',
          block: 'debtors',
          regexValue: '',
          llmValue: '644986285759',
        },
      ],
    });
    render(
      <LlmHintsProvider rawText="текст заявления" regexValues={{}} enabled>
        <Подсказки />
      </LlmHintsProvider>,
    );
    await waitFor(() => expect(mockStart).toHaveBeenCalled());
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await waitFor(() => expect(screen.getByTestId('прочее')).toHaveTextContent('644986285759'));
    expect(screen.getByTestId('карточка')).toHaveTextContent('молчит');
  });
});

describe('LlmHintsProvider — когда слой вообще не запускается', () => {
  beforeEach(() => {
    mockStart.mockReset();
    mockStart.mockResolvedValue({ job_id: 'x' });
    mockEnabled = true;
  });

  it('выключенная настройка НЕ создаёт задачу: это выключатель нагрузки, а не показа', async () => {
    mockEnabled = false;
    renderWith();
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('нет'));
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('не ипотека — задачи нет (на этой итерации поддержана только она)', async () => {
    renderWith({ enabled: false });
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('нет'));
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('пустой текст документа — задачи нет', async () => {
    renderWith({ rawText: '' });
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('нет'));
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('при включённой настройке и ипотеке задача создаётся', async () => {
    renderWith();
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(1));
  });

  it('недоступный слой не ломает форму: ошибка старта проглатывается', async () => {
    mockStart.mockRejectedValue(new Error('503'));
    renderWith();
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('нет'));
  });
});
