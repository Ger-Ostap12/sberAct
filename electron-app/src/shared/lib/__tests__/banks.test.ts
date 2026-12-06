import { matchBankKey, normalizeBanks } from '../banks';
import { Bank } from '../../constants/banks';

// Фикстура в форме ответа /banks (подмножество единого реестра).
const BANKS: Bank[] = [
  {
    display: 'Сбербанк',
    inn: '7707083893',
    ogrn: '1027700132195',
    address: 'г. Москва',
    aliases: ['пао сбербанк', 'сбербанк', 'сбер банк', 'сбер'],
  },
  {
    display: 'ВТБ',
    inn: '7702070139',
    ogrn: '1027739609391',
    address: 'г. СПб',
    aliases: ['втб', 'пао втб', 'втб банк', 'банк втб'],
  },
  {
    display: 'Т-Банк',
    inn: '7710140679',
    ogrn: '1027700130275',
    address: 'г. Москва',
    aliases: ['тинькофф', 'тинькофф банк', 'т-банк', 'т банк', 'тбанк'],
  },
  {
    display: 'Промсвязьбанк (ПСБ)',
    inn: '7744000912',
    ogrn: '1027739019142',
    address: 'г. Ярославль',
    aliases: ['псб', 'промсвязьбанк', 'промсвязь'],
  },
];

describe('matchBankKey', () => {
  it('точное совпадение по display', () => {
    expect(matchBankKey('Сбербанк', BANKS)).toBe('Сбербанк');
    expect(matchBankKey('ВТБ', BANKS)).toBe('ВТБ');
  });

  it('распознаёт по алиасам (регистр игнорируется)', () => {
    expect(matchBankKey('ПАО Сбербанк', BANKS)).toBe('Сбербанк');
    expect(matchBankKey('СБЕРБАНК РОССИИ', BANKS)).toBe('Сбербанк');
    expect(matchBankKey('Банк ВТБ (ПАО)', BANKS)).toBe('ВТБ');
    expect(matchBankKey('АО «Тинькофф Банк»', BANKS)).toBe('Т-Банк');
    expect(matchBankKey('Промсвязьбанк', BANKS)).toBe('Промсвязьбанк (ПСБ)');
  });

  it('вариант «сбер банк» с пробелом', () => {
    expect(matchBankKey('Сбер банк', BANKS)).toBe('Сбербанк');
  });

  it('null на неизвестном банке', () => {
    expect(matchBankKey('Неизвестный Банк', BANKS)).toBeNull();
  });

  it('null на пустом/undefined входе', () => {
    expect(matchBankKey('', BANKS)).toBeNull();
    expect(matchBankKey(undefined, BANKS)).toBeNull();
  });

  it('null на пустом реестре (бэкенд недоступен)', () => {
    expect(matchBankKey('ПАО Сбербанк', [])).toBeNull();
  });

  it('приоритет — первый банк в списке, чей алиас совпал', () => {
    // «сбер» стоит раньше «втб»: строка с обоими → Сбербанк
    expect(matchBankKey('Сбербанк и ВТБ', BANKS)).toBe('Сбербанк');
  });
});

describe('normalizeBanks — реестр приходит извне и бывает неполным', () => {
  it('запись без aliases не уносит остальной реестр', () => {
    const { banks, dropped } = normalizeBanks([
      { display: 'Сбербанк', inn: '1', ogrn: '2', address: 'a', aliases: ['сбербанк'] },
      { display: 'Банк без алиасов', inn: '3', ogrn: '4', address: 'b' },
    ]);
    expect(banks).toHaveLength(2);
    expect(dropped).toBe(0);
    expect(banks[1]?.aliases).toEqual([]);
    expect(matchBankKey('ПАО Сбербанк', banks)).toBe('Сбербанк');
    expect(matchBankKey('Банк без алиасов', banks)).toBe('Банк без алиасов');
  });

  it('запись без имени выбрасывается и считается', () => {
    const { banks, dropped } = normalizeBanks([
      { inn: '1', aliases: ['нет имени'] },
      { display: '   ' },
      null,
      { display: 'ВТБ', aliases: ['втб'] },
    ]);
    expect(banks.map((b) => b.display)).toEqual(['ВТБ']);
    expect(dropped).toBe(3);
  });

  it('мусор вместо массива даёт пустой реестр, а не падение', () => {
    expect(normalizeBanks(undefined).banks).toEqual([]);
    expect(normalizeBanks({ banks: [] }).banks).toEqual([]);
    expect(
      normalizeBanks([{ display: 'Банк', aliases: ['ok', 42, null] }]).banks[0]?.aliases,
    ).toEqual(['ok']);
  });
});
