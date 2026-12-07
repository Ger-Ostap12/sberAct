import { fieldsReducer, type Fields } from '../fieldsReducer';
import type { Bank } from '@shared/constants';

// Правила подстановки полей: выбор кредитора, дефолты суда, автозаполнение по
// проверке LLM. Без рендера формы.

const БАНКИ: Bank[] = [
  {
    display: 'Сбербанк',
    inn: '7707083893',
    ogrn: '1027700132195',
    address: 'г. Москва, ул. Вавилова, 19',
    aliases: ['сбербанк'],
  },
];

const поля = (over: Fields = {}): Fields => ({ ...over });

describe('fieldsReducer — правка поля', () => {
  it('ставит значение и не трогает остальные', () => {
    const стало = fieldsReducer(поля({ courtName: 'АС' }), {
      type: 'field/set',
      field: 'inn',
      value: '123',
    });
    expect(стало).toEqual({ courtName: 'АС', inn: '123' });
  });
});

describe('fieldsReducer — выбор кредитора', () => {
  it('банк из реестра заполняет реквизиты и чистит почтовый адрес', () => {
    const стало = fieldsReducer(поля({ creditorPostalAddress: 'старый' }), {
      type: 'creditor/pick',
      value: 'Сбербанк',
      banks: БАНКИ,
    });
    expect(стало.creditorName).toBe('Сбербанк');
    expect(стало.creditorInn).toBe('7707083893');
    expect(стало.creditorAddress).toContain('Вавилова');
    expect(стало.creditorPostalAddress).toBe('');
  });

  it('«ФНС» сохраняет распознанное имя инспекции', () => {
    const стало = fieldsReducer(поля({ creditorName: 'ФНС России в лице Межрайонной ИФНС № 13' }), {
      type: 'creditor/pick',
      value: 'ФНС',
      banks: БАНКИ,
    });
    expect(стало.creditorName).toContain('Межрайонной');
  });

  it('«ФНС» вместо чужого имени даёт общий текст для ручного ввода', () => {
    const стало = fieldsReducer(поля({ creditorName: 'ПАО Сбербанк' }), {
      type: 'creditor/pick',
      value: 'ФНС',
      banks: БАНКИ,
    });
    expect(стало.creditorName).toBe('ФНС России');
  });

  it('«Другой банк» и пустой выбор чистят все реквизиты', () => {
    const было = поля({
      creditorName: 'Сбербанк',
      creditorInn: '7707083893',
      creditorOgrn: '1027700132195',
      creditorAddress: 'г. Москва',
      creditorPostalAddress: 'а/я 1',
    });
    for (const value of ['OTHER', '']) {
      const стало = fieldsReducer(было, { type: 'creditor/pick', value, banks: БАНКИ });
      expect(стало.creditorName).toBe('');
      expect(стало.creditorInn).toBe('');
      expect(стало.creditorAddress).toBe('');
      expect(стало.creditorPostalAddress).toBe('');
    }
  });

  it('незнакомый банк реквизитов не выдумывает', () => {
    const стало = fieldsReducer(поля({ creditorInn: '1' }), {
      type: 'creditor/pick',
      value: 'Банк, которого нет',
      banks: БАНКИ,
    });
    expect(стало.creditorInn).toBe('');
  });
});

describe('fieldsReducer — название суда', () => {
  it('подставляет дефолты справочника и падеж', () => {
    const стало = fieldsReducer(поля(), {
      type: 'courtName/set',
      value: 'Ворошиловский районный суд',
    });
    expect(стало.courtName).toBe('Ворошиловский районный суд');
    expect(стало.courtEmail).toBeTruthy();
    expect(стало.mortgageCourtNameGenitive).toBeTruthy();
  });

  it('введённое юристом не затирает', () => {
    const стало = fieldsReducer(поля({ courtEmail: 'свой@суд.рф' }), {
      type: 'courtName/set',
      value: 'Ворошиловский районный суд',
    });
    expect(стало.courtEmail).toBe('свой@суд.рф');
  });

  it('незнакомый суд оставляет только имя', () => {
    const стало = fieldsReducer(поля(), { type: 'courtName/set', value: 'Суд, которого нет' });
    expect(стало.courtName).toBe('Суд, которого нет');
    expect(стало.courtEmail).toBeUndefined();
  });
});

describe('fieldsReducer — автозаполнение по проверке LLM', () => {
  it('заполняет только пустые поля', () => {
    const стало = fieldsReducer(поля({ inn: '111' }), {
      type: 'llm/fill',
      fills: [
        { field: 'inn', value: '222' },
        { field: 'ogrn', value: '333' },
      ],
    });
    expect(стало.inn).toBe('111');
    expect(стало.ogrn).toBe('333');
  });

  it('без изменений возвращает ту же ссылку: лишнего рендера нет', () => {
    const было = поля({ inn: '111' });
    expect(fieldsReducer(было, { type: 'llm/fill', fills: [{ field: 'inn', value: '222' }] })).toBe(
      было,
    );
    expect(fieldsReducer(было, { type: 'llm/fill', fills: [] })).toBe(было);
  });

  it('пустое значение проверки поле не портит', () => {
    const стало = fieldsReducer(поля(), { type: 'llm/fill', fills: [{ field: 'inn', value: '' }] });
    expect(стало.inn).toBeUndefined();
  });
});
