// Общая обвязка сквозных тестов: фейковый бэкенд, собранный фронт на :3000,
// запуск Electron и файл-заявление. Один набор поднимает приложение один раз,
// а сценарии возвращаются к первому шагу перезагрузкой окна.
import { expect, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeBackend } from './fake-backend';
import { startStaticServer } from './static-server';

const КОРЕНЬ = path.resolve(__dirname, '..');

export interface Стенд {
  приложение: ElectronApplication;
  окно: Page;
  бэкенд: Awaited<ReturnType<typeof startFakeBackend>>;
  заявление: string;
  /** Вернуться к первому шагу: окно перезагружается, состояние мастера чистое. */
  сначала: () => Promise<void>;
  закрыть: () => Promise<void>;
}

/** Настоящий файл с расширением .docx: содержимое неважно, разбор делает фейк,
 *  но форма проверяет именно расширение. */
function сделатьЗаявление(): string {
  const файл = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sberact-e2e-')), 'Заявление.docx');
  fs.writeFileSync(файл, Buffer.from('PK\u0003\u0004e2e-docx'));
  return файл;
}

export async function поднять(): Promise<Стенд> {
  expect(
    fs.existsSync(path.join(КОРЕНЬ, 'electron-app', 'build', 'index.html')),
    'Соберите фронт: npm run build',
  ).toBe(true);

  // Фейк поднимается ДО Electron: main.js видит живой /health и не запускает
  // настоящий питоновский бэкенд (ветка «Detected running backend»).
  const бэкенд = await startFakeBackend();
  const статика = await startStaticServer(path.join(КОРЕНЬ, 'electron-app', 'build'));
  const заявление = сделатьЗаявление();

  const приложение = await electron.launch({
    args: [КОРЕНЬ],
    cwd: КОРЕНЬ,
    env: { ...process.env, SBERACT_E2E: '1' },
  });
  const окно = await приложение.firstWindow();
  await окно.waitForLoadState('domcontentloaded');

  const сначала = async () => {
    await окно.reload();
    await окно.waitForLoadState('domcontentloaded');
    await expect(окно.getByRole('heading', { name: 'Загрузка заявления' })).toBeVisible({
      timeout: 30000,
    });
  };

  return {
    приложение,
    окно,
    бэкенд,
    заявление,
    сначала,
    закрыть: async () => {
      await приложение?.close();
      await бэкенд?.stop();
      await статика?.stop();
    },
  };
}

/** Загрузить заявление и дождаться экрана выбора дела. */
export async function загрузить(стенд: Стенд): Promise<void> {
  await стенд.окно.locator('input[type="file"]').setInputFiles(стенд.заявление);
  await expect(стенд.окно.getByRole('heading', { name: 'Выберите тип дела' })).toBeVisible({
    timeout: 30000,
  });
}

/** Есть ли на форме поле с таким значением. Поля подписаны соседним
 *  Typography, а не <label>, поэтому ищем по значению. */
export function естьЗначение(окно: Page, значение: string): Promise<boolean> {
  return окно.evaluate(
    (искомое) =>
      Array.from(document.querySelectorAll('input')).some(
        (поле) => (поле as HTMLInputElement).value === искомое,
      ),
    значение,
  );
}
