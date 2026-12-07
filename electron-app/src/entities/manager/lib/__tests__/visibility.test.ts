import { managerFields } from '../visibility';
import type { ApplicationKind } from '@entities/act/model';

// Таблица решений юристов. Раньше правило жило двумя строками в теле формы и
// проверялось только через рендер всего экрана.

type Случай = [ApplicationKind, boolean, boolean, boolean, boolean];

const ТАБЛИЦА: Случай[] = [
  // вид заявления, самобанкрот, ФНС, показать СРО, показать ФИО
  ['initiation', false, false, true, false],
  ['initiation', false, true, true, true],
  ['initiation', true, false, true, false],
  ['initiation', true, true, true, false],
  ['rtk', false, false, false, true],
  ['rtk', false, true, false, true],
  ['rtk', true, false, false, false],
  ['rtk', true, true, false, false],
];

describe('поля блока «Управляющий»', () => {
  it.each(ТАБЛИЦА)(
    '%s, самобанкрот=%s, ФНС=%s → СРО=%s, ФИО=%s',
    (applicationKind, selfBankruptcy, fnsCreditor, showSro, showFio) => {
      expect(managerFields({ applicationKind, selfBankruptcy, fnsCreditor })).toEqual({
        showSro,
        showFio,
      });
    },
  );

  it('включение в РТК СРО не спрашивает: управляющий уже утверждён', () => {
    expect(
      managerFields({ applicationKind: 'rtk', selfBankruptcy: false, fnsCreditor: false }).showSro,
    ).toBe(false);
  });

  it('самобанкрот кандидатуру не называет ни при каком заявителе', () => {
    for (const fnsCreditor of [true, false])
      expect(
        managerFields({ applicationKind: 'initiation', selfBankruptcy: true, fnsCreditor }).showFio,
      ).toBe(false);
  });
});
