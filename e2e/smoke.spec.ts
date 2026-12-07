// Сквозной дымовой тест: собранное приложение, заявление .docx, путь до акта.
// Юнит-тесты проверяют разметку, а этот — что окно открывается, мост до
// бэкенда работает и документ доезжает до генерации.
import { test, expect } from '@playwright/test';
import { загрузить, естьЗначение, поднять, Стенд } from './app';

let стенд: Стенд;

test.beforeAll(async () => {
  стенд = await поднять();
});

test.afterAll(async () => {
  await стенд?.закрыть();
});

test('заявление доезжает от загрузки до сформированного акта', async () => {
  const окно = стенд.окно;
  await expect(окно.getByRole('heading', { name: 'Загрузка заявления' })).toBeVisible({
    timeout: 30000,
  });

  await загрузить(стенд);
  expect(стенд.бэкенд.запросы).toContain('POST /analyze-document');

  await окно.getByText('Банкротство', { exact: true }).click();

  // На форме видно то, что отдал бэкенд: номер дела из разбора.
  await expect
    .poll(() => естьЗначение(окно, 'А53-1111/2026'), {
      timeout: 30000,
      message: 'номер дела из разбора не доехал до формы',
    })
    .toBe(true);

  // Кнопка включается только когда выбраны тип лица, вид залога и хотя бы один акт.
  await окно.getByRole('radio', { name: 'Физ.лицо' }).check();
  await окно.getByRole('checkbox', { name: 'Без залога' }).check();
  const продолжить = окно.getByRole('button', { name: 'Продолжить' });
  await expect(продолжить).toBeEnabled({ timeout: 30000 });
  await продолжить.click();
  await окно.getByRole('button', { name: 'Сгенерировать документ' }).click();

  await expect(окно.getByText(/успешно сгенерирован/)).toBeVisible({
    timeout: 30000,
  });
  expect(стенд.бэкенд.запросы).toContain('POST /generate-document');
});

// §U блок 1: окно отрезано и от файловой системы, и от сети. Проверяем в живом
// приложении, а не в моках — именно здесь ошибка настройки была бы незаметна.
test('окно не может прочитать файл, которого юрист не выбирал', async () => {
  const результат = await стенд.окно.evaluate(async () => {
    const мост = (
      window as unknown as { electronAPI: { readFile: (h: unknown) => Promise<unknown> } }
    ).electronAPI;
    try {
      await мост.readFile({ id: 'C:/Windows/win.ini', name: 'win.ini' });
      return 'прочитал';
    } catch (ошибка) {
      return `отказ: ${(ошибка as Error).message}`;
    }
  });
  expect(результат).toMatch(/^отказ:/);
});

test('окно не может само постучаться в бэкенд', async () => {
  const результат = await стенд.окно.evaluate(async () => {
    try {
      const ответ = await fetch('http://127.0.0.1:8000/health');
      return `дошло: ${ответ.status}`;
    } catch (ошибка) {
      return `заблокировано: ${(ошибка as Error).message}`;
    }
  });
  expect(результат).toMatch(/^заблокировано:/);
});

test('запрос в обход белого списка отклоняет main', async () => {
  const результат = await стенд.окно.evaluate(async () => {
    const мост = (
      window as unknown as {
        electronAPI: { backendRequest: (d: unknown) => Promise<unknown> };
      }
    ).electronAPI;
    try {
      await мост.backendRequest({ path: '/openapi.json', method: 'GET' });
      return 'прошло';
    } catch (ошибка) {
      return `отказ: ${(ошибка as Error).message}`;
    }
  });
  expect(результат).toMatch(/не разрешён/);
});
