import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DocumentPreview from '../DocumentPreview';
import { ALL_TEMPLATES } from '@entities/act';
import type { ExtractedData } from '@entities/document';

// Предпросмотр по КАЖДОМУ шаблону. Прежде это был снапшот на 12 801 строку:
// он падал на любой правке вёрстки и ничего не утверждал по существу. Здесь
// проверяется то, что обязано держаться: шаблон назван, у каждого его поля
// показано ИМЕННО его значение из разбора, а незаполненное помечено словами.

const ЗНАЧЕНИЯ: Record<string, string> = {
  applicantName: 'ООО «Ромашка»',
  applicantAddress: '344000, г. Ростов-на-Дону, ул. Ленина, д. 1',
  courtName: 'Арбитражный суд Ростовской области',
  caseNumber: 'А53-12345/2024',
  creditorName: 'ПАО Сбербанк',
  debtorName: 'Иванов Иван Иванович',
  principalDebt: '100000',
  loanDebt: '90000',
  interest: '5000',
  penalties: '1000',
  forfeit: '2000',
  totalDebt: '108000',
  principalDebt13: '100000',
  interest14: '5000',
  forfeit15: '2000',
  stateDuty16: '3240',
  creditAmount: '500000',
  inn: '6100000000',
  ogrn: '1026100000000',
  ogrnip: '304616900000000',
  bankCommission: '500',
  kfhHeadName: 'Петров Пётр Петрович',
  mortgageCollateralDescription1221: 'Квартира, 61:44:0010203:15',
  ipCollateralContractNumber: 'ДЗ-1',
  ipCollateralContractDate: '01.02.2024',
  ipCollateralClaimAmount: '108000',
  mortgageCreditAmount111: '500000',
  mortgageStartingPrice1225: '400000',
  mortgageCourtName002: 'Арбитражный суд Ростовской области',
  mortgageCourtAddress001: '344000, г. Ростов-на-Дону',
  mortgageRepresentative22: 'Сидоров С.С.',
  debtSnapshotDate88: '01.01.2024',
};

const разбор = (): ExtractedData => ({
  documentType: 'rtk_application',
  confidence: 1,
  entityType: 'legal',
  fields: { ...ЗНАЧЕНИЯ },
  obligations: [],
  collaterals: [],
  rawText: '',
  metadata: { pageCount: 1, wordCount: 1, language: 'ru' },
});

/** Карточка «Выбранный шаблон»: имя и поля шаблона проверяются в ней, а не по
 *  всему экрану — то же имя печатает и область предпросмотра справа. */
const карточкаШаблона = () =>
  screen
    .getByRole('heading', { name: 'Выбранный шаблон' })
    .closest('.MuiCardContent-root') as HTMLElement;

const показать = (шаблон: (typeof ALL_TEMPLATES)[number]) =>
  render(
    <DocumentPreview
      extractedData={разбор()}
      selectedTemplate={шаблон}
      onDocumentGenerated={() => {}}
      onBack={() => {}}
      onNewDocument={() => {}}
    />,
  );

describe('предпросмотр по шаблонам', () => {
  it('каталог шаблонов не пуст: иначе таблица ниже проверяет пустоту', () => {
    expect(ALL_TEMPLATES.length).toBeGreaterThan(20);
  });

  ALL_TEMPLATES.forEach((шаблон) => {
    describe(`шаблон ${шаблон.id}`, () => {
      it('назван и описан, кнопка генерации доступна', () => {
        показать(шаблон);
        expect(screen.getByRole('heading', { name: 'Предварительный просмотр' })).toBeVisible();
        const карточка = карточкаШаблона();
        // getAllByText: у части шаблонов имя совпадает с категорией («КФХ»,
        // «Умерший»), и точное совпадение находит оба элемента.
        for (const текст of [шаблон.name, шаблон.description, шаблон.category]) {
          expect(within(карточка).getAllByText(текст)[0]).toBeVisible();
        }
        expect(screen.getByRole('button', { name: 'Сгенерировать документ' })).toBeEnabled();
      });

      it('каждое поле шаблона показано со своим значением разбора', () => {
        показать(шаблон);
        const карточка = карточкаШаблона();

        for (const поле of шаблон.fields) {
          const подпись = within(карточка).getAllByText(поле.label)[0] as HTMLElement;
          const строка = подпись.closest('li') as HTMLElement;
          // Значение стоит ВТОРОЙ строкой под подписью: юрист сверяет пару
          // «что подставится» — «чем подставится», и перепутать их нельзя.
          const ожидаемое = ЗНАЧЕНИЯ[поле.name] ?? 'Не указано';
          expect(within(строка).getByText(ожидаемое)).toBeVisible();
        }
      });

      it('в предпросмотр не протекают служебные значения', () => {
        const { container } = показать(шаблон);
        expect(container.textContent).not.toMatch(/undefined|\[object Object\]|NaN/);
      });
    });
  });
});
