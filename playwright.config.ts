// Сквозные тесты Electron. Запуск: npm run test:e2e (нужен собранный фронт).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // Окно одно на весь набор: параллельный запуск дрался бы за порт 8000.
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: [['list']],
  retries: 0,
});
