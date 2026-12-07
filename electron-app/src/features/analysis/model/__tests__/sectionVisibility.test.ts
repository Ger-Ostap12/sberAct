import { describe, expect, it } from 'vitest';
import { sectionVisibility, type SectionId, type VisibilityContext } from '../sectionVisibility';

const БАНКРОТСТВО: VisibilityContext = {
  mode: 'bankruptcy',
  applicationKind: 'initiation',
  selfBankruptcy: false,
  fnsCreditor: false,
  debtorStatus: null,
  hasCreditorsList: false,
};

// Таблица: строка — расклад дела, значения — секции, которые в нём должны быть
// видны и скрыты. Остальные секции в строке не проверяются намеренно: иначе
// таблица превратится в копию правил.
const ТАБЛИЦА: Array<{
  имя: string;
  контекст: VisibilityContext;
  видны: SectionId[];
  скрыты: SectionId[];
}> = [
  {
    имя: 'банкротство, банк-кредитор, инициирование',
    контекст: БАНКРОТСТВО,
    видны: [
      'warnings',
      'actSelection',
      'court',
      'dates',
      'debtors',
      'creditor',
      'manager',
      'thirdParties',
      'finances',
      'paymentOrders',
      'priorCollection',
      'obligations',
      'collateral',
    ],
    скрыты: [
      'mortgageKind',
      'solidaryLiability',
      'claimResolution',
      'representative',
      'respondentRepresentative',
      'coborrower',
      'guarantor',
      'mortgageProperty',
      'fnsColumns',
      'liquidation',
      'absentDebtor',
      'deceased',
      'creditorsList',
      'family',
    ],
  },
  {
    имя: 'включение в РТК: платёжных поручений нет',
    контекст: { ...БАНКРОТСТВО, applicationKind: 'rtk' },
    видны: ['actSelection', 'finances'],
    скрыты: ['paymentOrders'],
  },
  {
    имя: 'ФНС: ни третьих лиц, ни обязательств, ни залога; раскладка колонками',
    контекст: { ...БАНКРОТСТВО, fnsCreditor: true },
    видны: ['fnsColumns', 'creditor'],
    скрыты: ['manager', 'thirdParties', 'obligations', 'collateral', 'finances', 'priorCollection'],
  },
  {
    имя: 'самобанкрот: нет кредитора-заявителя и финансов, есть семья',
    контекст: { ...БАНКРОТСТВО, selfBankruptcy: true, hasCreditorsList: true },
    видны: ['family', 'creditorsList', 'obligations'],
    скрыты: ['creditor', 'finances'],
  },
  {
    имя: 'самобанкрот у ФНС: финансы скрыты и в колонке',
    контекст: { ...БАНКРОТСТВО, selfBankruptcy: true, fnsCreditor: true },
    видны: ['fnsColumns', 'family'],
    скрыты: ['finances', 'creditor'],
  },
  {
    имя: 'ликвидируемый должник',
    контекст: { ...БАНКРОТСТВО, debtorStatus: 'liquidation' },
    видны: ['liquidation'],
    скрыты: ['absentDebtor', 'deceased'],
  },
  {
    имя: 'отсутствующий должник',
    контекст: { ...БАНКРОТСТВО, debtorStatus: 'absent' },
    видны: ['absentDebtor'],
    скрыты: ['liquidation', 'deceased'],
  },
  {
    имя: 'умерший должник',
    контекст: { ...БАНКРОТСТВО, debtorStatus: 'deceased' },
    видны: ['deceased'],
    скрыты: ['liquidation', 'absentDebtor'],
  },
  {
    имя: 'ипотека: свои блоки вместо управляющего, актов и залога',
    контекст: { ...БАНКРОТСТВО, mode: 'mortgage' },
    видны: [
      'mortgageKind',
      'solidaryLiability',
      'claimResolution',
      'representative',
      'respondentRepresentative',
      'coborrower',
      'guarantor',
      'mortgageProperty',
      'court',
      'dates',
      'debtors',
      'creditor',
      'thirdParties',
      'finances',
      'obligations',
    ],
    скрыты: [
      'warnings',
      'actSelection',
      'manager',
      'fnsColumns',
      'collateral',
      'paymentOrders',
      'priorCollection',
      'liquidation',
      'absentDebtor',
      'deceased',
      'family',
    ],
  },
  {
    имя: 'ипотека со статусом должника: блоки статуса всё равно не показываются',
    контекст: { ...БАНКРОТСТВО, mode: 'mortgage', debtorStatus: 'deceased' },
    видны: ['mortgageProperty'],
    скрыты: ['deceased'],
  },
];

describe('видимость секций формы', () => {
  ТАБЛИЦА.forEach(({ имя, контекст, видны, скрыты }) => {
    it(имя, () => {
      const карта = sectionVisibility(контекст);
      // Сравниваем словарями: в отчёте видно, какая именно секция разошлась.
      const ожидание: Partial<Record<SectionId, boolean>> = {};
      видны.forEach((id) => (ожидание[id] = true));
      скрыты.forEach((id) => (ожидание[id] = false));
      const получено: Partial<Record<SectionId, boolean>> = {};
      Object.keys(ожидание).forEach((id) => (получено[id as SectionId] = карта[id as SectionId]));
      expect(получено).toEqual(ожидание);
    });
  });

  it('финансы в ФНС-колонке зависят только от самобанкротства', () => {
    const фнс = sectionVisibility({ ...БАНКРОТСТВО, fnsCreditor: true });
    expect(фнс.financesInFnsColumn).toBe(true);
    const самобанкрот = sectionVisibility({
      ...БАНКРОТСТВО,
      fnsCreditor: true,
      selfBankruptcy: true,
    });
    expect(самобанкрот.financesInFnsColumn).toBe(false);
  });
});
