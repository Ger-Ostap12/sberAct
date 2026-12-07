import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DocumentAnalysis from '../DocumentAnalysis';
import type { DocumentData, ExtractedData } from '@entities/document';

// Состав формы анализа. Прежде это был снапшот на 4 306 строк: он падал на
// любой правке вёрстки и не говорил, что именно обязано быть на экране. Здесь
// проверяется состав блоков, попадание значений разбора в свои поля и условие
// перехода дальше.

const документ: DocumentData = {
  filePath: 'test.docx',
  fileName: 'test.docx',
  fileSize: 12345,
  uploadDate: new Date('2024-01-01T00:00:00Z'),
};

const разбор = (): ExtractedData => ({
  documentType: 'rtk_application',
  confidence: 0.9,
  entityType: 'legal',
  fields: {
    applicantName: 'ООО «Ромашка»',
    applicantAddress: '344000, г. Ростов-на-Дону, ул. Ленина, д. 1',
    courtName: 'Арбитражный суд Ростовской области',
    caseNumber: 'А53-12345/2024',
    creditorName: 'ПАО Сбербанк',
    debtorName: 'Иванов Иван Иванович',
    principalDebt: '100000',
    interest: '5000',
    totalDebt: '108000',
  },
  obligations: [
    {
      id: 'o1',
      contractNumber: '123',
      contractDate: '01.02.2024',
      obligationType: 'Кредитный договор',
    },
  ],
  collaterals: [],
  thirdParties: [],
  debtors: [{ id: 'd1', name: 'Иванов Иван Иванович', inn: '610000000000', address: 'г. Ростов' }],
  rawText: 'Текст заявления',
  metadata: { pageCount: 1, wordCount: 2, language: 'ru' },
});

const показать = () =>
  render(
    <DocumentAnalysis
      documentData={документ}
      extractedData={разбор()}
      onAnalysisComplete={() => {}}
      onBack={() => {}}
    />,
  );

describe('состав формы анализа', () => {
  it('блоки идут в том порядке, в котором их смотрит юрист', () => {
    показать();
    expect(screen.getAllByRole('heading').map((э) => э.textContent)).toEqual([
      'Анализ документа',
      'Информация о документе',
      'Выбор типа судебного акта',
      'Выбор лица',
      'Вид заявления',
      'Выбор залога',
      '1. Принятие',
      '2. Промежуточные',
      '3. Финальные СА',
      'Извлеченные данные',
      'Судебная информация',
      'Даты и сроки',
      'Данные должника',
      'Информация о кредиторе',
      'Арбитражный управляющий',
      'Третьи лица',
      'Финансовые данные',
      'Платёжные поручения',
      'Сведения о взыскании',
      'Обязательства',
      'Обязательство 1 — № 123',
      'Залог',
    ]);
  });

  it('значения разбора стоят в своих полях', () => {
    показать();
    // toBeInTheDocument, а не toBeVisible: часть значений живёт в скрытом
    // input'е выпадающего списка MUI — проверяем именно значение поля.
    for (const значение of [
      'Арбитражный суд Ростовской области',
      'А53-12345/2024',
      'ПАО Сбербанк',
      '610000000000',
    ]) {
      expect(screen.getByDisplayValue(значение)).toBeInTheDocument();
    }
    // Должник приезжает и карточкой списка, и зеркалом в плоских полях.
    expect(screen.getAllByDisplayValue('Иванов Иван Иванович').length).toBeGreaterThan(0);
    // Обязательство из разбора: вид договора стоит в своей карточке.
    const обязательство = screen
      .getByRole('heading', { name: 'Обязательство 1 — № 123' })
      .closest('.MuiPaper-root') as HTMLElement;
    expect(within(обязательство).getByDisplayValue('Кредитный договор')).toBeInTheDocument();
  });

  it('сведения о документе показаны над формой', () => {
    показать();
    const карточка = screen
      .getByRole('heading', { name: 'Информация о документе' })
      .closest('.MuiCardContent-root') as HTMLElement;
    expect(within(карточка).getByText(/Файл: test\.docx/)).toBeVisible();
    // Чем разбор счёл документ — это решение, а не оформление.
    expect(
      within(карточка).getByText('Заявление о включении в реестр требований кредиторов'),
    ).toBeVisible();
  });

  it('галки актов разложены по трём колонкам выбора', () => {
    показать();
    for (const имя of ['Определение о принятии', 'Отложение', 'Решение реализация']) {
      expect(screen.getByRole('checkbox', { name: имя })).toBeInTheDocument();
    }
  });

  it('без выбранного залога дальше не пускает', () => {
    показать();
    // Категория лица приезжает из разбора, залог юрист выбирает сам — пока он
    // не выбран, акт печатать нечем.
    expect(screen.getByRole('button', { name: /Продолжить/ })).toBeDisabled();
  });
});
