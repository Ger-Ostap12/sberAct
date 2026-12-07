// Сборка с картой бандла: `npm run build:stats` пишет `build/stats.html`.
// Отдельный скрипт, а не переменная в npm-скрипте: на Windows `VAR=1 cmd`
// не работает, а тащить ради одной переменной cross-env незачем.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ФРОНТ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const итог = spawnSync('npx', ['vite', 'build'], {
  cwd: ФРОНТ,
  env: { ...process.env, VISUALIZE: '1' },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(итог.status ?? 1);
