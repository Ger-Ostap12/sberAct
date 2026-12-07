import { describe, expect, it } from 'vitest';
import type { ExtractedData } from '@entities/document';
import {
  detectCollateralType,
  limitDebtors,
  seedCollaterals,
  seedCreditors,
  seedForm,
  seedMortgageProperties,
  seedObligations,
  seedThirdParties,
} from '../seedFromExtracted';
import { seedFields } from '../seedFields';

const разбор = (данные: Partial<ExtractedData>): ExtractedData => данные as ExtractedData;

describe('вид залога по описанию', () => {
  it('транспорт, недвижимость и всё прочее', () => {
    expect(detectCollateralType('Автомобиль Lada, VIN X')).toBe('auto');
    expect(detectCollateralType('Квартира, кадастровый номер 1:2:3')).toBe('real_estate');
    expect(detectCollateralType('Товар в обороте')).toBe('other');
  });
});

describe('засев залога', () => {
  it('описание есть: вид определяется, адрес и кадастр достаются из описания', () => {
    const [залог] = seedCollaterals(
      разбор({
        collaterals: [
          {
            description:
              'Квартира, адрес: г. Москва, ул. Ленина, д. 1, кадастровый номер 77:01:1:2',
          } as never,
        ],
      }),
    );
    expect(залог?.collateralType).toBe('real_estate');
    expect(залог?.cadastralNumber).toBe('77:01:1:2');
    expect(залог?.otherDescription).toBe('');
  });

  it('вид «иное»: описание остаётся на карточке', () => {
    const [залог] = seedCollaterals(
      разбор({ collaterals: [{ otherDescription: 'Товар в обороте' } as never] }),
    );
    expect(залог?.collateralType).toBe('other');
    expect(залог?.otherDescription).toBe('Товар в обороте');
  });

  it('массива нет, есть плоское описание: одна карточка', () => {
    const карточки = seedCollaterals(
      разбор({ fields: { mortgageCollateralDescription1221: 'Автомобиль, VIN X' } }),
    );
    expect(карточки).toHaveLength(1);
    expect(карточки[0]?.collateralType).toBe('auto');
  });

  it('залога нет совсем: записей нет (а не пустая карточка)', () => {
    expect(seedCollaterals(разбор({}))).toEqual([]);
  });
});

describe('должник в банкротстве один', () => {
  it('разбор дал двух: остаётся первый, юрист получает пометку с именами', () => {
    const { debtors, notice } = limitDebtors(
      [
        { id: '1', name: 'Иванов' },
        { id: '2', name: 'Петров' },
      ] as never,
      false,
    );
    expect(debtors).toHaveLength(1);
    expect(notice).toContain('Иванов');
    expect(notice).toContain('Петров');
  });

  it('ипотека: ответчиков может быть несколько, пометки нет', () => {
    const { debtors, notice } = limitDebtors(
      [
        { id: '1', name: 'Иванов' },
        { id: '2', name: 'Петров' },
      ] as never,
      true,
    );
    expect(debtors).toHaveLength(2);
    expect(notice).toBeNull();
  });
});

describe('засев прочих списков', () => {
  it('третье лицо из старого плоского формата', () => {
    const лица = seedThirdParties(разбор({ fields: { thirdPartyName: 'Сидоров' } }));
    expect(лица).toHaveLength(1);
    expect(лица[0]?.name).toBe('Сидоров');
  });

  it('кредитор остаётся один: суд называет заявленного', () => {
    const список = seedCreditors(
      разбор({ creditors: [{ name: 'Банк' }, { name: 'МФО' }] as never }),
    );
    expect(список).toHaveLength(1);
    expect(список[0]?.name).toBe('Банк');
  });

  it('ипотека: период взыскания садится в первое обязательство', () => {
    const [первое, второе] = seedObligations(
      разбор({
        obligations: [{ contractNumber: '1' }, { contractNumber: '2' }] as never,
        fields: { mortgagePeriodStart120: '01.01.2024', mortgagePeriodEnd121: '01.02.2024' },
      }),
      true,
    );
    expect(первое?.collectionPeriodFrom).toBe('01.01.2024');
    expect(второе?.collectionPeriodFrom).toBeUndefined();
  });

  it('банкротство: период взыскания не подставляется', () => {
    const [первое] = seedObligations(
      разбор({
        obligations: [{ contractNumber: '1' }] as never,
        fields: { mortgagePeriodStart120: '01.01.2024' },
      }),
      false,
    );
    expect(первое?.collectionPeriodFrom).toBeUndefined();
  });

  it('пустой массив предметов ипотеки с бэкенда не подхватывает плоские поля', () => {
    const [объект] = seedMortgageProperties(
      разбор({
        mortgageProperties: [],
        fields: { mortgageCollateralDescription1221: 'Квартира' },
      }),
    );
    expect(объект?.description).toBe('');
  });

  it('массива нет: объект собирается из плоских полей', () => {
    const [объект] = seedMortgageProperties(
      разбор({ fields: { mortgageCollateralDescription1221: 'Квартира' } }),
    );
    expect(объект?.description).toBe('Квартира');
  });
});

describe('засев плоских полей', () => {
  it('кредитор по умолчанию и зеркальные пары', () => {
    const поля = seedFields(разбор({ fields: { debtorName: 'Иванов', inn: '1234567890' } }), false);
    expect(поля.creditorName).toBe('ПАО Сбербанк');
    expect(поля.applicantName).toBe('Иванов');
    expect(поля.companyInn).toBe('1234567890');
  });

  it('ссудный и основной долг зеркалятся в обе стороны', () => {
    expect(seedFields(разбор({ fields: { loanDebt: '100' } }), false).principalDebt).toBe('100');
    expect(seedFields(разбор({ fields: { principalDebt: '100' } }), false).loanDebt).toBe('100');
  });

  it('ипотека: суд и представитель переезжают из полей шаблона', () => {
    const поля = seedFields(
      разбор({
        fields: {
          mortgageCourtName002: 'Ленинский районный суд',
          mortgageCourtAddress001: 'ул. Суда, 1',
          mortgageRepresentative22: 'Петров П.П.',
        },
      }),
      true,
    );
    expect(поля.courtName).toBe('Ленинский районный суд');
    expect(поля.courtAddress).toBe('ул. Суда, 1');
    expect(поля.representativeName).toBe('Петров П.П.');
  });
});

describe('форма целиком', () => {
  it('списки получают свои id, пометка о должниках доезжает', () => {
    const засев = seedForm(
      разбор({
        debtors: [{ name: 'Иванов' }, { name: 'Петров' }] as never,
        fields: { debtorName: 'Иванов' },
      }),
      false,
    );
    expect(засев.data.debtors).toHaveLength(1);
    expect(засев.data.debtors?.[0]?.id).toBeTruthy();
    expect(засев.debtorsNotice).toContain('Петров');
    expect(засев.fields.applicantName).toBe('Иванов');
  });

  it('вид ипотеки берётся с бэкенда только в режиме ипотеки', () => {
    const данные = разбор({ mortgageKind: 'military' });
    expect(seedForm(данные, true).mortgageKind).toBe('military');
    expect(seedForm(данные, false).mortgageKind).toBeUndefined();
  });
});
