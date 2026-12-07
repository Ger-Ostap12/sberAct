import { actsReducer, НАЧАЛЬНЫЕ_АКТЫ, type ActsState } from '../actsReducer';
import { COLLATERAL_NO_DUTY_ID, SIMPLIFIED_ACT_IDS } from '../../lib/intermediateActs';
import type { SelectedAct } from '@entities/act';
import type { Collateral } from '@entities/collateral';

// Правила выбора актов раньше жили в эффектах формы и проверялись только через
// рендер всего экрана. Теперь они здесь и проверяются таблицей.

const акт = (over: Partial<SelectedAct> & { id: string }): SelectedAct =>
  ({ name: over.id, category: 'intermediate', selected: false, ...over }) as SelectedAct;

const состояние = (over: Partial<ActsState> = {}): ActsState => ({
  ...НАЧАЛЬНЫЕ_АКТЫ,
  ...over,
});

const залог = (type: Collateral['collateralType']): Collateral =>
  ({ id: type, collateralType: type, objectName: 'о', collateralValue: '1' }) as Collateral;

describe('выбор актов', () => {
  it('переключение отмечает и снимает один акт', () => {
    const было = состояние({ selectedActs: [акт({ id: 'a' }), акт({ id: 'b' })] });
    const стало = actsReducer(было, { type: 'acts/toggle', actId: 'a' });
    expect(стало.selectedActs.map((a) => a.selected)).toEqual([true, false]);
  });

  it('групповая отметка включению в РТК даёт вид процедуры', () => {
    const было = состояние({
      entityType: 'individual',
      selectedActs: [акт({ id: 'final_rtk_inclusion', category: 'final' })],
    });
    const стало = actsReducer(было, {
      type: 'acts/bulk',
      ids: ['final_rtk_inclusion'],
      selected: true,
      introducedProcedure: 'realization',
    });
    expect(стало.selectedActs[0]!.selected).toBe(true);
    expect(стало.selectedActs[0]!.rtkVariant).toBe('realization');
  });

  it('чужая типу лица процедура не подставляется — берётся доступная', () => {
    const было = состояние({
      entityType: 'legal',
      selectedActs: [акт({ id: 'final_rtk_inclusion', category: 'final' })],
    });
    const стало = actsReducer(было, {
      type: 'acts/bulk',
      ids: ['final_rtk_inclusion'],
      selected: true,
      introducedProcedure: 'realization',
    });
    expect(['competition', 'observation', 'registry']).toContain(стало.selectedActs[0]!.rtkVariant);
  });

  it('вид процедуры включает акт сам', () => {
    const было = состояние({
      selectedActs: [акт({ id: 'final_rtk_inclusion', category: 'final' })],
    });
    const стало = actsReducer(было, {
      type: 'acts/rtkVariant',
      actId: 'final_rtk_inclusion',
      variant: 'registry',
    });
    expect(стало.selectedActs[0]).toMatchObject({ selected: true, rtkVariant: 'registry' });
  });

  it('дополнительное поле акта не задевает соседние акты', () => {
    const было = состояние({ selectedActs: [акт({ id: 'a' }), акт({ id: 'b' })] });
    const стало = actsReducer(было, {
      type: 'acts/additionalField',
      actId: 'b',
      field: 'reason',
      value: 'основание',
    });
    expect(стало.selectedActs[1]!.additionalFields?.reason).toBe('основание');
    expect(стало.selectedActs[0]!.additionalFields).toBeUndefined();
  });
});

describe('вид заявления и статус должника', () => {
  it('переход в РТК снимает самобанкротство', () => {
    const стало = actsReducer(состояние({ selfBankruptcy: true }), {
      type: 'applicationKind/set',
      value: 'rtk',
    });
    expect(стало.selfBankruptcy).toBe(false);
  });

  it('возврат к инициированию самобанкротство не включает сам', () => {
    const стало = actsReducer(состояние({ selfBankruptcy: false }), {
      type: 'applicationKind/set',
      value: 'initiation',
    });
    expect(стало.selfBankruptcy).toBe(false);
  });

  it.each([
    ['deceased', 'legal', true],
    ['deceased', 'individual', false],
    ['absent', 'individual', true],
    ['liquidation', 'individual', true],
    ['absent', 'legal', false],
  ] as const)('статус %s при типе лица %s сбрасывается: %s', (статус, тип, сбросится) => {
    const стало = actsReducer(состояние({ debtorStatus: статус, entityType: тип }), {
      type: 'debtorStatus/validate',
    });
    expect(стало.debtorStatus).toBe(сбросится ? null : статус);
  });
});

describe('залог', () => {
  it('галки вида идут за карточками', () => {
    const стало = actsReducer(состояние(), {
      type: 'collateralKinds/fromCards',
      collaterals: [залог('auto')],
      fnsCreditor: false,
    });
    expect(стало.collateralKinds).toMatchObject({ auto: true, realEstate: false });
  });

  it('у ФНС залога не бывает: галки пустые даже при карточках', () => {
    const стало = actsReducer(состояние(), {
      type: 'collateralKinds/fromCards',
      collaterals: [залог('real_estate')],
      fnsCreditor: true,
    });
    expect(стало.collateralKinds).toMatchObject({ realEstate: false, auto: false, other: false });
  });

  it.each([
    [{ realEstate: false, auto: false, other: false }, 'no_collateral'],
    [{ realEstate: false, auto: true, other: false }, 'collateral_auto'],
    [{ realEstate: true, auto: true, other: false }, 'collateral'],
    [{ realEstate: false, auto: false, other: true }, 'collateral'],
  ] as const)('виды %o сводятся к %s', (виды, ожидание) => {
    const стало = actsReducer(состояние({ collateralKinds: виды }), {
      type: 'collateralOption/sync',
    });
    expect(стало.collateralOption).toBe(ожидание);
  });

  it('залоговый акт идёт за составом залога', () => {
    // Залоговый акт существует только у включения в РТК.
    const было = состояние({
      applicationKind: 'rtk',
      collateralKinds: { realEstate: true, auto: false, other: false },
      selectedActs: [акт({ id: COLLATERAL_NO_DUTY_ID })],
    });
    expect(actsReducer(было, { type: 'acts/syncCollateralAct' }).selectedActs[0]!.selected).toBe(
      true,
    );
    const без = actsReducer(
      { ...было, collateralKinds: { realEstate: false, auto: false, other: false } },
      { type: 'acts/syncCollateralAct' },
    );
    expect(без.selectedActs[0]!.selected).toBe(false);
    // Вне РТК акта нет вовсе, залог на него не влияет.
    const инициирование = actsReducer(
      { ...было, applicationKind: 'initiation' },
      { type: 'acts/syncCollateralAct' },
    );
    expect(инициирование.selectedActs[0]!.selected).toBe(false);
  });
});

describe('автоматические наборы актов', () => {
  it('включение в РТК оставляет один финальный акт', () => {
    const было = состояние({
      applicationKind: 'rtk',
      entityType: 'individual',
      selectedActs: [
        акт({ id: 'final_realization', category: 'final', selected: true }),
        акт({ id: 'final_rtk_inclusion', category: 'final' }),
        акт({ id: 'acceptance', selected: true }),
      ],
    });
    const стало = actsReducer(было, { type: 'acts/syncFinal', introducedProcedure: 'realization' });
    expect(стало.selectedActs[0]!.selected).toBe(false);
    expect(стало.selectedActs[1]!.selected).toBe(true);
    // Промежуточные акты правило не трогает.
    expect(стало.selectedActs[2]!.selected).toBe(true);
  });

  it('у ФНС акт «без госпошлины» снимается', () => {
    const было = состояние({
      selectedActs: [акт({ id: 'acceptance_no_motion_no_duty', selected: true })],
    });
    expect(
      actsReducer(было, { type: 'acts/syncDuty', fnsCreditor: true }).selectedActs[0]!.selected,
    ).toBe(false);
    expect(
      actsReducer(было, { type: 'acts/syncDuty', fnsCreditor: false }).selectedActs[0]!.selected,
    ).toBe(true);
  });

  it('акты упрощёнки — только у включения в РТК', () => {
    const было = состояние({ selectedActs: SIMPLIFIED_ACT_IDS.map((id) => акт({ id })) });
    expect(
      actsReducer(
        { ...было, applicationKind: 'rtk' },
        { type: 'acts/syncSimplified' },
      ).selectedActs.every((a) => a.selected),
    ).toBe(true);
    expect(
      actsReducer(
        { ...было, applicationKind: 'initiation' },
        { type: 'acts/syncSimplified' },
      ).selectedActs.some((a) => a.selected),
    ).toBe(false);
  });
});
