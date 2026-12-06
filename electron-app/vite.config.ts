/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Сборка относительными путями: Electron грузит фронт через file://, и
// root-absolute `/static/...` там уезжает в корень диска.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Папка сборки и порт разработки оставлены прежними: на них настроены
  // main.js, CSP, electron-builder и сквозной тест.
  build: {
    outDir: 'build',
    sourcemap: true,
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  // pdf.js берёт воркер и wasm-декодеры из статики по document.baseURI,
  // а не через бандлер — см. shared комментарий в PdfPanel.
  publicDir: 'public',
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/setupTests.ts'],
    // Реализации моков сбрасываются между тестами: так вёл себя прогон CRA,
    // и тесты на это опираются (задают поведение в beforeEach).
    mockReset: true,
    css: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Описания типов (.d.ts) кода не содержат: в знаменателе им не место.
      exclude: [
        'src/**/__tests__/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/setupTests.ts',
      ],
      // Порог равен текущему замеру. Числа НЕ сравнимы с прежними: провайдер
      // v8 считает иначе, чем istanbul у CRA (строки выше, функции ниже).
      thresholds: { statements: 84, branches: 85, functions: 64, lines: 84 },
    },
  },
});
