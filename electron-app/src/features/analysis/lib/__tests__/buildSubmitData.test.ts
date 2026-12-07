import { buildSubmitData, SubmitDataInput } from '../buildSubmitData';
import { ExtractedData } from '@entities/document';

const baseAnalysis = (fields: Record<string, string> = {}): ExtractedData => ({
  documentType: 'rtk_application',
  confidence: 1,
  entityType: 'individual',
  fields: { ...fields },
  obligations: [],
  collaterals: [],
  thirdParties: [],
  debtors: [],
  rawText: '',
  metadata: { pageCount: 1, wordCount: 1, language: 'ru' },
});

const run = (over: Partial<SubmitDataInput>): ExtractedData =>
  buildSubmitData({
    analysisResult: baseAnalysis(),
    editedFields: {},
    entityType: null,
    collateralOption: null,
    debtorStatus: null,
    applicationKind: 'initiation',
    selectedActs: [],
    ...over,
  });

describe('buildSubmitData — приоритет editedFields', () => {
  it('editedFields перекрывают analysisResult.fields', () => {
    const r = buildSubmitData({
      analysisResult: baseAnalysis({ courtName: 'Старый суд', caseNumber: 'A-1' }),
      editedFields: { courtName: 'Новый суд' },
      entityType: null,
      collateralOption: null,
      debtorStatus: null,
      applicationKind: 'initiation',
      selectedActs: [],
    });
    expect(r.fields.courtName).toBe('Новый суд');
    expect(r.fields.caseNumber).toBe('A-1');
  });
});

describe('buildSubmitData — finalEntityType', () => {
  it('ip и kfh → individual', () => {
    expect(run({ entityType: 'ip' }).entityType).toBe('individual');
    expect(run({ entityType: 'kfh' }).entityType).toBe('individual');
  });
  it('legal → legal, individual → individual', () => {
    expect(run({ entityType: 'legal' }).entityType).toBe('legal');
    expect(run({ entityType: 'individual' }).entityType).toBe('individual');
  });
  it('null → берётся из analysisResult.entityType', () => {
    const r = buildSubmitData({
      analysisResult: { ...baseAnalysis(), entityType: 'legal' },
      editedFields: {},
      entityType: null,
      collateralOption: null,
      debtorStatus: null,
      applicationKind: 'initiation',
      selectedActs: [],
    });
    expect(r.entityType).toBe('legal');
  });
});

describe('buildSubmitData — ФИО судьи', () => {
  it('приводит judge к «Фамилия И.О.»', () => {
    const r = run({ editedFields: { judge: 'Иванов Иван Иванович' } });
    expect(r.fields.judge).toBe('Иванов И.И.');
  });
});

describe('buildSubmitData — синхронизация сумм', () => {
  it('loanDebt → principalDebt(+13), если principalDebt пуст', () => {
    const r = run({ editedFields: { loanDebt: '100' } });
    expect(r.fields.principalDebt).toBe('100');
    expect(r.fields.principalDebt13).toBe('100');
  });
  it('principalDebt → loanDebt, если loanDebt пуст', () => {
    const r = run({ editedFields: { principalDebt: '200' } });
    expect(r.fields.loanDebt).toBe('200');
  });
  it('interest ↔ interest14', () => {
    expect(run({ editedFields: { interest: '5' } }).fields.interest14).toBe('5');
    expect(run({ editedFields: { interest14: '6' } }).fields.interest).toBe('6');
  });
  it('forfeit ↔ forfeit15', () => {
    expect(run({ editedFields: { forfeit: '7' } }).fields.forfeit15).toBe('7');
    expect(run({ editedFields: { forfeit15: '8' } }).fields.forfeit).toBe('8');
  });
  it('penalties → forfeit15 и forfeit, если forfeit15 пуст', () => {
    const r = run({ editedFields: { penalties: '9' } });
    expect(r.fields.forfeit15).toBe('9');
    expect(r.fields.forfeit).toBe('9');
  });
  it('stateDuty ↔ stateDuty16', () => {
    expect(run({ editedFields: { stateDuty: '3' } }).fields.stateDuty16).toBe('3');
    expect(run({ editedFields: { stateDuty16: '4' } }).fields.stateDuty).toBe('4');
  });
  // Решение Андрея 09.10.2026: три поля маркера [13] несут ОДНО значение —
  // то, что юрист видит в поле «Основной долг» (`principalDebt || loanDebt`).
  // Прежде при двух разных числах оба уезжали на бэкенд как есть, и в акт
  // попадало то, которое раньше оказалось в словаре, а не то, что на экране
  // (корпус-11/-12: вместо основного долга печаталась ОБЩАЯ сумма).
  it('при двух разных числах в [13] побеждает показанное на форме', () => {
    const r = run({ editedFields: { loanDebt: '100', principalDebt: '999' } });
    expect(r.fields.principalDebt).toBe('999');
    expect(r.fields.principalDebt13).toBe('999');
    expect(r.fields.loanDebt).toBe('999');
  });
  it('остальные парные поля по-прежнему не перезаписываются', () => {
    const r = run({ editedFields: { interest: '5', interest14: '6' } });
    expect(r.fields.interest).toBe('5');
    expect(r.fields.interest14).toBe('6');
  });
});

// Бэкенд склоняет фамилию судьи по падежу контекста, а род берёт из отчества.
describe('buildSubmitData — падежи ФИО судьи', () => {
  it('короткая форма идёт в judge, полная — в judgeFullName', () => {
    const r = run({ editedFields: { judge: 'Ерёмин Филипп Фёдорович' } });
    expect(r.fields.judge).toBe('Ерёмин Ф.Ф.');
    expect(r.fields.judgeFullName).toBe('Ерёмин Филипп Фёдорович');
  });

  it('уже сокращённое ФИО не ломается и дублируется в полное', () => {
    const r = run({ editedFields: { judge: 'Власова Н.Ю.' } });
    expect(r.fields.judge).toBe('Власова Н.Ю.');
    expect(r.fields.judgeFullName).toBe('Власова Н.Ю.');
  });

  it('без судьи поля не появляются', () => {
    const r = run({});
    expect(r.fields.judgeFullName).toBeUndefined();
  });
});

describe('buildSubmitData — выбранные акты', () => {
  it('сериализует только выбранные акты', () => {
    const r = run({
      selectedActs: [
        { id: 'a1', name: 'Акт 1', category: 'final', selected: true },
        { id: 'a2', name: 'Акт 2', category: 'final', selected: false },
      ],
    });
    expect(r.fields.selectedActsIds).toBe('a1');
    const data = JSON.parse(r.fields.selectedActsData as string);
    expect(data).toHaveLength(1);
    expect(data[0].id).toBe('a1');
  });

  it('передаёт выбор пользователя (entityType/collateralOption/debtorStatus/applicationKind)', () => {
    const r = run({
      entityType: 'legal',
      collateralOption: 'no_collateral',
      debtorStatus: 'absent',
      applicationKind: 'initiation',
    });
    expect(r.fields.selectedEntityType).toBe('legal');
    expect(r.fields.selectedCollateralOption).toBe('no_collateral');
    expect(r.fields.selectedDebtorStatus).toBe('absent');
    expect(r.fields.selectedApplicationKind).toBe('other');
  });

  // Бэкенд знает три вида, фронт — две оси: инициирование + флаг самобанкротства.
  it('самобанкротство уезжает на бэкенд как kind=self', () => {
    const r = run({ applicationKind: 'initiation', selfBankruptcy: true });
    expect(r.fields.selectedApplicationKind).toBe('self');
  });

  it('инициирование без флага уезжает как kind=other', () => {
    const r = run({ applicationKind: 'initiation', selfBankruptcy: false });
    expect(r.fields.selectedApplicationKind).toBe('other');
  });

  it('включение в РТК уезжает как kind=rtk и флаг самобанкротства его не перебивает', () => {
    const r = run({ applicationKind: 'rtk', selfBankruptcy: true });
    expect(r.fields.selectedApplicationKind).toBe('rtk');
  });
});

describe('buildSubmitData — резолютивная часть только для РТК', () => {
  it.each([false, true])(
    'не отправляет старый флаг инициирования, самобанкрот=%s',
    (selfBankruptcy) => {
      const result = run({
        applicationKind: 'initiation',
        selfBankruptcy,
        shortText: true,
        analysisResult: baseAnalysis({ selectedShortText: 'true' }),
        editedFields: { selectedShortText: 'true' },
      });
      expect(result.fields.selectedShortText).toBeUndefined();
    },
  );
  it('сохраняет выбор резолютивной части для РТК', () => {
    expect(run({ applicationKind: 'rtk', shortText: true }).fields.selectedShortText).toBe('true');
    expect(
      run({ applicationKind: 'rtk', shortText: false }).fields.selectedShortText,
    ).toBeUndefined();
  });
});

it('выбранный акт РТК заменяет скрытый вариант анализа и не отправляет снятые акты', () => {
  const result = run({
    applicationKind: 'rtk',
    entityType: 'individual',
    analysisResult: baseAnalysis({
      introducedProcedure: 'competition',
      final_rtk_inclusion_variant: 'competition',
    }),
    selectedActs: [
      {
        id: 'final_rtk_inclusion',
        name: 'Реализация',
        category: 'final',
        selected: true,
        rtkVariant: 'realization',
      },
      { id: 'final_competition', name: 'Конкурсное', category: 'final', selected: false },
    ],
  });
  expect(result.fields.final_rtk_inclusion_variant).toBe('realization');
  expect(result.fields.selectedActsIds).toBe('final_rtk_inclusion');
  const acts = JSON.parse(result.fields.selectedActsData!);
  expect(acts).toHaveLength(1);
  expect(acts[0].rtkVariant).toBe('realization');
});

it('снятый акт РТК не оставляет скрытого варианта из анализа', () => {
  expect(
    run({
      applicationKind: 'initiation',
      analysisResult: baseAnalysis({ final_rtk_inclusion_variant: 'competition' }),
      selectedActs: [],
    }).fields.final_rtk_inclusion_variant,
  ).toBeUndefined();
});

it('снятый пользователем статус заменяет старый статус анализа', () => {
  const result = run({
    entityType: 'legal',
    debtorStatus: null,
    analysisResult: baseAnalysis({
      selectedDebtorStatus: 'liquidation',
      debtorStatus: 'liquidation',
    }),
  });
  expect(result.fields.selectedDebtorStatus).toBe('');
});

it('сохраняет скрытые публикации и отдельно передаёт исправленные даты штампа и Моего Арбитра', () => {
  const hidden = {
    messageNumber: '998877665',
    efirsbPublicationDate: '12.08.2026',
    kommersantNumber: '321',
    kommersantDate: '14.08.2026',
  };
  const r = run({
    analysisResult: baseAnalysis(hidden),
    editedFields: {
      applicationReceiptDate23: '2026-08-17',
      courtSubmissionDate24: '2026-08-18',
    },
  });
  expect(r.fields).toMatchObject({
    ...hidden,
    applicationReceiptDate23: '2026-08-17',
    courtSubmissionDate24: '2026-08-18',
  });
});
