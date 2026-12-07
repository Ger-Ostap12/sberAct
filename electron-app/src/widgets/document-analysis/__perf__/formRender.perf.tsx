// Замер формы анализа на эталонном документе: во что обходится один символ в
// поле и сколько секций перерисовывается на одну принятую правку.
//
// Запуск — `npm run perf` (отдельный конфиг, в обычный прогон не попадает).
// Цифры уходят в `docs/frontend-perf.json`, откуда их берёт `npm run baseline`.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentData, ExtractedData } from '@entities/document';
import DocumentAnalysis from '../DocumentAnalysis';

// Счётчик рендеров живёт в hoisted: фабрика подмены не видит переменные файла.
const замер = vi.hoisted(() => ({ рендеров: new Map<string, number>() }));

// Каждая секция подменяется обёрткой-счётчиком. Обёртка стоит ВНУТРИ мемо
// виджета: когда мемо отсекает перерисовку, счётчик молчит — ровно это и
// нужно измерить.
vi.mock('@features/analysis', async (исходный) => {
  const Реакт = await import('react');
  const модуль = (await исходный()) as Record<string, unknown>;
  const подмена: Record<string, unknown> = { ...модуль };
  for (const [имя, значение] of Object.entries(модуль)) {
    const компонент = значение as React.ComponentType<Record<string, unknown>> | undefined;
    if (!/^[A-Z]/.test(имя) || !компонент) continue;
    if (typeof компонент !== 'function' && typeof компонент !== 'object') continue;
    const Обёртка = (пропсы: Record<string, unknown>) => {
      замер.рендеров.set(имя, (замер.рендеров.get(имя) ?? 0) + 1);
      return Реакт.createElement(компонент, пропсы);
    };
    Обёртка.displayName = `Счётчик(${имя})`;
    подмена[имя] = Обёртка;
  }
  return подмена;
});

const документ: DocumentData = {
  filePath: 'эталон.docx',
  fileName: 'эталон.docx',
  fileSize: 123456,
  uploadDate: new Date('2024-01-01T00:00:00Z'),
};

/** Эталон: заявление, на котором видно большинство секций формы. */
const эталон = (): ExtractedData => ({
  documentType: 'rtk_application',
  confidence: 0.9,
  entityType: 'individual',
  fields: {
    applicantName: 'ПАО Сбербанк',
    applicantAddress: '117997, г. Москва, ул. Вавилова, д. 19',
    courtName: 'Арбитражный суд Ростовской области',
    caseNumber: 'А53-12345/2024',
    creditorName: 'ПАО Сбербанк',
    debtorName: 'Иванов Иван Иванович',
    principalDebt: '1000000',
    interest: '50000',
    penalties: '7000',
    totalDebt: '1057000',
    managerName: 'Петров Пётр Петрович',
    managerInn: '610000000001',
    contractNumber: '123-КД',
    contractDate: '01.02.2024',
  },
  obligations: [
    {
      id: 'o1',
      contractNumber: '123-КД',
      contractDate: '01.02.2024',
      obligationType: 'Кредитный договор',
    },
    {
      id: 'o2',
      contractNumber: '456-ПР',
      contractDate: '05.03.2024',
      obligationType: 'Договор поручительства',
    },
  ],
  collaterals: [
    {
      id: 'z1',
      collateralType: 'real_estate',
      objectName: 'Квартира',
      collateralValue: '3500000',
      cadastralNumber: '61:44:0000000:1',
      address: 'г. Ростов-на-Дону, ул. Ленина, д. 1',
    },
  ],
  thirdParties: [{ id: 't1', name: 'Сидорова Анна Ивановна', address: 'г. Ростов-на-Дону' }],
  debtors: [
    { id: 'd1', name: 'Иванов Иван Иванович', inn: '610000000000', address: 'г. Ростов-на-Дону' },
    { id: 'd2', name: 'Иванова Мария Петровна', inn: '610000000002', address: 'г. Ростов-на-Дону' },
  ],
  rawText: 'Текст заявления '.repeat(200),
  metadata: { pageCount: 12, wordCount: 3200, language: 'ru' },
});

/** Миллисекунды реальными часами: поддельные таймеры не должны их искажать. */
const мс = (от: bigint) => Number(process.hrtime.bigint() - от) / 1e6;

const сумма = (счётчики: Map<string, number>) => [...счётчики.values()].reduce((и, н) => и + н, 0);

describe('производительность формы анализа', () => {
  it('замер: монтирование, символ, принятая правка', async () => {
    const началоМонтирования = process.hrtime.bigint();
    render(
      <DocumentAnalysis
        documentData={документ}
        extractedData={эталон()}
        onAnalysisComplete={() => {}}
        onBack={() => {}}
      />,
    );
    const монтирование = мс(началоМонтирования);
    const секцийПриМонтировании = замер.рендеров.size;
    const рендеровПриМонтировании = сумма(замер.рендеров);

    const поле = screen.getByDisplayValue('А53-12345/2024');
    const слово = 'А53-99999/2026';

    // Символ остаётся внутри поля (FieldInput печатает в своём состоянии):
    // здесь мы меряем именно эту часть, без подъёма значения наверх.
    замер.рендеров.clear();
    const посимвольно: number[] = [];
    for (let i = 0; i < слово.length; i++) {
      const начало = process.hrtime.bigint();
      fireEvent.change(поле, { target: { value: слово.slice(0, i + 1) } });
      посимвольно.push(мс(начало));
    }
    const символСреднее = посимвольно.reduce((а, б) => а + б, 0) / посимвольно.length;
    const символХудший = Math.max(...посимвольно);
    const секцийНаСимвол = замер.рендеров.size;

    // Уход из поля поднимает значение наверх сразу, без ожидания паузы: так
    // в замер попадает перерисовка, а не сон таймера.
    замер.рендеров.clear();
    const началоКоммита = process.hrtime.bigint();
    await act(async () => {
      fireEvent.blur(поле);
    });
    const коммит = мс(началоКоммита);
    const перерисовано = [...замер.рендеров.keys()].sort();
    const секции = перерисовано.filter((имя) => /Section$|Warning$/.test(имя));

    const отчёт = {
      дата: new Date().toISOString().slice(0, 10),
      монтирование_мс: Number(монтирование.toFixed(0)),
      секций_при_монтировании: секцийПриМонтировании,
      рендеров_при_монтировании: рендеровПриМонтировании,
      символ_мс_среднее: Number(символСреднее.toFixed(1)),
      символ_мс_худший: Number(символХудший.toFixed(1)),
      секций_на_символ: секцийНаСимвол,
      коммит_мс: Number(коммит.toFixed(0)),
      секций_на_коммит: секции.length,
      компонентов_на_коммит: перерисовано.length,
      перерисовано_на_коммит: перерисовано,
    };
    const файл = path.resolve(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      '..',
      'docs',
      'frontend-perf.json',
    );
    fs.mkdirSync(path.dirname(файл), { recursive: true });
    fs.writeFileSync(файл, JSON.stringify(отчёт, null, 2) + '\n', 'utf8');
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(отчёт, null, 2));

    // Порог намеренно щадящий: ловим деградацию, а не микросекунды.
    expect(символСреднее).toBeLessThan(100);
    // Набор символа не должен поднимать значение наверх ни одной секции.
    expect(секцийНаСимвол).toBe(0);
    // Принятая правка перерисовывает ровно свою секцию (цель §U 6.2).
    expect(секции).toEqual(['CourtSection']);
  }, 60000);
});
