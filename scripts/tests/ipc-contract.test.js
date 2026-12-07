const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Документ каналов собирается из `src/shared/ipc.d.ts`. Тест держит его
// свежим: отставший документ хуже отсутствующего — по нему принимают решения.
const ГЕНЕРАТОР = path.join(
  __dirname,
  '..',
  '..',
  'electron-app',
  'scripts',
  'ipcContract.mjs',
);

test('документ каналов IPC не отстал от контракта', async () => {
  const { построить, ДОКУМЕНТ } = await import('file://' + ГЕНЕРАТОР.replace(/\\/g, '/'));
  assert.ok(fs.existsSync(ДОКУМЕНТ), 'соберите документ: npm run docs:ipc -- --write');
  assert.equal(
    fs.readFileSync(ДОКУМЕНТ, 'utf8'),
    построить(),
    'документ каналов отстал: npm run docs:ipc -- --write',
  );
});

test('у каждого канала в документе найден обработчик в main', async () => {
  const { построить } = await import('file://' + ГЕНЕРАТОР.replace(/\\/g, '/'));
  // «не найден» означает либо канал без реализации, либо что регистрацию
  // перестали видеть — и то и другое ломает окно молча.
  assert.ok(!построить().includes('не найден'));
});
