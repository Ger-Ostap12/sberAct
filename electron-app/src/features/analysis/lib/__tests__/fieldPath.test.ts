import { describe, expect, it } from 'vitest';
import { parseFieldKey } from '../fieldPath';

// Формат ключа общий с бэкендом (fieldQuality, fieldIssues). Ошибка в разборе
// выглядит как «подсказка не появилась», поэтому проверяем обе стороны:
// запись списка разбирается, плоское поле и мусор — нет.

describe('разбор ключа поля', () => {
  it('запись списка разбирается на список, номер и поле', () => {
    expect(parseFieldKey('debtors[0].address')).toEqual({
      list: 'debtors',
      index: 0,
      sub: 'address',
    });
    expect(parseFieldKey('mortgageProperties[12].cadastralNumber')).toEqual({
      list: 'mortgageProperties',
      index: 12,
      sub: 'cadastralNumber',
    });
  });

  it('плоское поле и негодный ключ дают null', () => {
    // Словарём, а не проверкой на каждый ключ: падение показывает, КАКОЙ ключ
    // разобрался не так (второй аргумент expect правилами набора запрещён).
    const негодные = [
      'courtName',
      '',
      'debtors[].inn',
      'debtors[a].inn',
      'debtors[0]',
      'debtors[0].',
      'debtors.0.inn',
      'debtors[0].inn.extra',
    ];
    const разобрано = Object.fromEntries(негодные.map((к) => [к, parseFieldKey(к)]));
    expect(разобрано).toEqual(Object.fromEntries(негодные.map((к) => [к, null])));
  });
});
