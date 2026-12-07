/// <reference types="vitest" />
import { mergeConfig, defineConfig } from 'vite';
import основной from './vite.config';

// Замеры стоят отдельно от обычного прогона: они меряют время, а не поведение,
// и в общем наборе давали бы случайные красные на загруженной машине.
export default mergeConfig(
  основной,
  defineConfig({
    test: {
      include: ['src/**/__perf__/*.perf.tsx'],
      // Замер времени не делится с другими файлами: соседний поток искажает цифры.
      fileParallelism: false,
      coverage: { enabled: false },
    },
  }),
);
