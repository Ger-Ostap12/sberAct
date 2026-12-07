import { listsReducer, ЗАГОТОВКИ, type ListKey } from '../listsReducer';
import type { ExtractedData } from '@entities/document';

// Редьюсер списков проверяется без рендера формы: это и есть смысл переноса
// правил из обработчиков в модель.

const данные = (over: Partial<ExtractedData> = {}): ExtractedData =>
  ({ fields: {}, ...over }) as ExtractedData;

const СПИСКИ: ListKey[] = [
  'collaterals',
  'obligations',
  'thirdParties',
  'creditors',
  'mortgageProperties',
  'coborrowers',
  'guarantors',
  'heirs',
  'debtors',
];

describe('listsReducer', () => {
  it('без разбора править нечего: состояние не меняется', () => {
    expect(listsReducer(null, { type: 'list/add', list: 'debtors' })).toBeNull();
  });

  it.each(СПИСКИ)('добавляет запись в «%s» с собственным id', (список) => {
    const было = данные();
    const стало = listsReducer(было, { type: 'list/add', list: список })!;
    const записи = (стало as unknown as Record<string, { id: string }[]>)[список]!;
    expect(записи).toHaveLength(1);
    expect(записи[0]!.id).toBeTruthy();
    // Прежний объект не мутируется: форма сравнивает ссылки.
    expect(было).not.toBe(стало);
    expect((было as unknown as Record<string, unknown>)[список]).toBeUndefined();
  });

  it('правка меняет только названное поле', () => {
    const было = данные({ debtors: [{ ...ЗАГОТОВКИ.debtors(), name: 'Иванов', inn: '123' }] });
    const стало = listsReducer(было, {
      type: 'list/patch',
      list: 'debtors',
      index: 0,
      patch: { name: 'Петров' },
    })!;
    expect(стало.debtors![0]!.name).toBe('Петров');
    expect(стало.debtors![0]!.inn).toBe('123');
  });

  it('правка по несуществующему индексу не создаёт неполную запись', () => {
    // Регрессия: спред от undefined давал запись с одним полем, и акт печатался
    // с дырой вместо данных стороны.
    const было = данные({ debtors: [ЗАГОТОВКИ.debtors()] });
    const стало = listsReducer(было, {
      type: 'list/patch',
      list: 'debtors',
      index: 5,
      patch: { name: 'Петров' },
    });
    expect(стало).toBe(было);
  });

  it('удаление убирает запись по индексу и сохраняет порядок', () => {
    const было = данные({
      obligations: [
        { ...ЗАГОТОВКИ.obligations(), contractNumber: '1' },
        { ...ЗАГОТОВКИ.obligations(), contractNumber: '2' },
        { ...ЗАГОТОВКИ.obligations(), contractNumber: '3' },
      ],
    });
    const стало = listsReducer(было, { type: 'list/remove', list: 'obligations', index: 1 })!;
    expect(стало.obligations!.map((o) => o.contractNumber)).toEqual(['1', '3']);
  });

  it('удаление несуществующей записи ничего не меняет', () => {
    const было = данные({ obligations: [ЗАГОТОВКИ.obligations()] });
    expect(listsReducer(было, { type: 'list/remove', list: 'obligations', index: 3 })).toBe(было);
  });

  it('заготовка залога годится к показу сразу: тип проставлен, поля пустые', () => {
    const запись = ЗАГОТОВКИ.collaterals();
    expect(запись.collateralType).toBe('real_estate');
    expect(запись.objectName).toBe('');
  });
});
