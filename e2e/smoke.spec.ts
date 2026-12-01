// Сквозной дымовой тест: собранное приложение, заявление .docx, путь до акта.
// Снапшоты проверяют разметку, а этот тест — что окно открывается, мост до
// бэкенда работает и документ доезжает до генерации.
import { test, expect, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { startFakeBackend } from './fake-backend';
import { startStaticServer } from './static-server';

const ЗДЕСЬ = __dirname;
const КОРЕНЬ = path.resolve(ЗДЕСЬ, '..');

let приложение: ElectronApplication;
let окно: Page;
let бэкенд: Awaited<ReturnType<typeof startFakeBackend>>;
let заявление: string;
let статика: Awaited<ReturnType<typeof startStaticServer>>;

function сделатьЗаявление(): string {
  // Содержимое неважно: разбор делает бэкенд, а здесь он фейковый. Важно, что
  // это настоящий файл с расширением .docx — его проверяет форма.
  const файл = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sberact-e2e-')), 'Заявление.docx');
  fs.writeFileSync(файл, Buffer.from('PK\u0003\u0004e2e-docx'));
  return файл;
}

test.beforeAll(async () => {
  expect(
    fs.existsSync(path.join(КОРЕНЬ, 'electron-app', 'build', 'index.html')),
    'Соберите фронт: npm run build',
  ).toBe(true);

  // Фейк поднимается ДО Electron: main.js видит живой /health и не запускает
  // настоящий питоновский бэкенд (ветка «Detected running backend»).
  бэкенд = await startFakeBackend();
  статика = await startStaticServer(path.join(КОРЕНЬ, 'electron-app', 'build'));
  заявление = сделатьЗаявление();

  приложение = await electron.launch({
    args: [КОРЕНЬ],
    cwd: КОРЕНЬ,
    env: { ...process.env, SBERACT_E2E: '1' },
  });
  окно = await приложение.firstWindow();
  await окно.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  await приложение?.close();
  await бэкенд?.stop();
  await статика?.stop();
});

test('заявление доезжает от загрузки до сформированного акта', async () => {
  await expect(окно.getByRole('heading', { name: 'Загрузка заявления' })).toBeVisible({
    timeout: 30000,
  });

  await окно.locator('input[type="file"]').setInputFiles(заявление);

  // Разбор ушёл на бэкенд и вернулся — приложение перешло к выбору типа дела.
  await expect(окно.getByRole('heading', { name: 'Выберите тип дела' })).toBeVisible({
    timeout: 30000,
  });
  expect(бэкенд.запросы).toContain('POST /analyze-document');

  await окно.getByText('Банкротство', { exact: true }).click();

  // На форме видно то, что отдал бэкенд: номер дела из разбора.
  // Поля подписаны соседним Typography, а не <label>, поэтому сверяем значения
  // полей напрямую: нужен факт, что разбор доехал до формы.
  await expect
    .poll(
      () =>
        окно.evaluate(() =>
          Array.from(document.querySelectorAll('input')).some(
            (поле) => (поле as HTMLInputElement).value === 'А53-1111/2026',
          ),
        ),
      { timeout: 30000, message: 'номер дела из разбора не доехал до формы' },
    )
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
  expect(бэкенд.запросы).toContain('POST /generate-document');
});
