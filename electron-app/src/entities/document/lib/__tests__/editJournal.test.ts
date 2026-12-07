import { buildJournalRows, markEvent, MANUAL_FIELDS } from '../editJournal';
import { ExtractedData } from '@entities/document';

const разбор = (over: Partial<ExtractedData> = {}): ExtractedData =>
  ({
    fields: { creditorName: 'ПАО Сбербанк', totalDebt: '75 445,80', courtName: 'АС РО' },
    debtors: [{ name: 'Иванов Иван Иванович', inn: '614213424727', address: '' }],
    ...over,
  }) as ExtractedData;

describe('журнал правок — что разбор дал и что ушло в акт', () => {
  it('совпавшее поле тоже пишется: без него не посчитать долю правок', () => {
    const rows = buildJournalRows(разбор(), разбор(), 'заявление.docx');
    const суд = rows.find((r) => r.field === 'courtName');
    expect(суд).toMatchObject({ parsed: 'АС РО', final: 'АС РО', source: 'разбор' });
    expect(суд?.document).toBe('заявление.docx');
  });

  it('правка видна с обоими значениями', () => {
    const итог = разбор({ fields: { ...разбор().fields, totalDebt: '75 000,00' } });
    const rows = buildJournalRows(разбор(), итог);
    expect(rows.find((r) => r.field === 'totalDebt')).toMatchObject({
      parsed: '75 445,80',
      final: '75 000,00',
      source: 'форма',
      event: 'правка',
    });
  });

  it('очищенное поле — отдельное событие, а не пустая правка', () => {
    const итог = разбор({ fields: { ...разбор().fields, totalDebt: '' } });
    const rows = buildJournalRows(разбор(), итог);
    expect(rows.find((r) => r.field === 'totalDebt')?.event).toBe('очищено');
  });

  it('поля карточек пишутся с индексом', () => {
    const итог = разбор({
      debtors: [{ name: 'Петров Пётр Петрович', inn: '614213424727', address: '' }],
    } as Partial<ExtractedData>);
    const rows = buildJournalRows(разбор(), итог);
    expect(rows.find((r) => r.field === 'debtors[0].name')).toMatchObject({
      parsed: 'Иванов Иван Иванович',
      final: 'Петров Пётр Петрович',
      event: 'правка',
    });
  });

  it('пустое с обеих сторон не пишем: это не сведения, а шум', () => {
    const rows = buildJournalRows(разбор(), разбор());
    expect(rows.find((r) => r.field === 'debtors[0].address')).toBeUndefined();
  });

  it('поля, которые юрист всегда заполняет руками, не пишем', () => {
    const поля = { ...разбор().fields, hearingDate: '01.12.2026' };
    const rows = buildJournalRows(
      разбор({ fields: поля }),
      разбор({ fields: { ...поля, hearingDate: '15.12.2026' } }),
    );
    expect(MANUAL_FIELDS.has('hearingDate')).toBe(true);
    expect(rows.find((r) => r.field === 'hearingDate')).toBeUndefined();
  });

  it('без снимка разбора строк нет: сравнивать не с чем', () => {
    expect(buildJournalRows(undefined, разбор())).toEqual([]);
    expect(buildJournalRows(разбор(), undefined)).toEqual([]);
  });

  it('добавленная вручную карточка видна как правка', () => {
    const итог = разбор({
      debtors: [
        { name: 'Иванов Иван Иванович', inn: '614213424727', address: '' },
        { name: 'Сидорова Анна Петровна', inn: '', address: '' },
      ],
    } as Partial<ExtractedData>);
    const rows = buildJournalRows(разбор(), итог);
    expect(rows.find((r) => r.field === 'debtors[1].name')).toMatchObject({
      parsed: '',
      final: 'Сидорова Анна Петровна',
      event: 'правка',
    });
  });

  it('событие пометки несёт оба значения и судьбу', () => {
    expect(markEvent('debtors[0].name', 'принята', 'Иванов', 'Петров', 'дело.docx')).toEqual({
      document: 'дело.docx',
      field: 'debtors[0].name',
      parsed: 'Иванов',
      final: 'Петров',
      source: 'проверка',
      event: 'принята',
    });
  });
});
