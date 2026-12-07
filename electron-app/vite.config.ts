/// <reference types="vitest" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';

const путь = (относительный: string) => fileURLToPath(new URL(относительный, import.meta.url));

// Алиасы слоёв. Те же пути стоят в tsconfig.json: Vite собирает, tsc
// проверяет, и расхождение между ними — это «работает, но не компилируется».
const алиасы = {
  '@app': путь('./src/app'),
  '@pages': путь('./src/pages'),
  '@widgets': путь('./src/widgets'),
  '@features': путь('./src/features'),
  '@entities': путь('./src/entities'),
  '@shared': путь('./src/shared'),
  '@': путь('./src'),
};

// Сборка относительными путями: Electron грузит фронт через file://, и
// root-absolute `/static/...` там уезжает в корень диска.
// Карта бандла по требованию: `npm run build:stats` пишет `build/stats.html`
// и не замедляет обычную сборку.
const карта = process.env.VISUALIZE
  ? [visualizer({ filename: 'build/stats.html', gzipSize: true, template: 'treemap' })]
  : [];

export default defineConfig({
  base: './',
  plugins: [react(), ...карта],
  resolve: { alias: алиасы },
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
      // Поведения не содержат, а знаменатель портят: описания типов,
      // контракт транспорта (только объявления) и фасады модулей (только
      // реэкспорт).
      exclude: [
        'src/**/__tests__/**',
        'src/**/__perf__/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/setupTests.ts',
        'src/shared/api/contract.ts',
        'src/entities/*/model.ts',
        'src/**/index.ts',
      ],
      // Порог идёт за замером (§U 7.2) и опущен на единицу: прогон слегка
      // плавает. Цели плана — строки >= 80, ветки >= 75, функции >= 70 —
      // перекрыты. Функции ниже остальных потому, что обработчики разметки
      // в большинстве секций не нажимаются.
      thresholds: { statements: 91, branches: 88, functions: 71, lines: 91 },
    },
  },
});
