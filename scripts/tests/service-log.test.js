const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createServiceLog, MAX_FILES } = require('../../electron-app/serviceLog');
const { isServiceOutput } = require('../../electron-app/diagnostics');

test('журнал сервиса хранит пять файлов: старый сбой не вытесняется одним прогоном', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sber-rotate-'));
  try {
    // Строка ~137 байт при пределе 250: ротация через запись, семнадцать
    // записей дают восемь ротаций — больше, чем файлов в глубине.
    const log = createServiceLog('backend', dir, 250);
    for (let i = 1; i <= 17; i++) log.line('строка номер ' + i + ' '.repeat(100));
    const files = fs.readdirSync(dir).filter(name => name.startsWith('backend')).sort();
    assert.equal(MAX_FILES, 5);
    assert.deepEqual(files, ['backend.1.log', 'backend.2.log', 'backend.3.log', 'backend.4.log', 'backend.log']);
    const читать = name => fs.readFileSync(path.join(dir, name), 'utf8');
    assert(читать('backend.log').includes('номер 17'));
    // Прежняя глубина в два файла оставляла только две последние записи.
    assert(читать('backend.4.log').includes('номер 9'));
    assert(!fs.existsSync(path.join(dir, 'backend.5.log')));
  } finally {
    assert(path.basename(dir).startsWith('sber-rotate-'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('вывод сервисов в журнал Electron второй раз не пишется', () => {
  assert.equal(isServiceOutput('Python stdout: INFO:app:готово'), true);
  assert.equal(isServiceOutput('Python stderr: Traceback'), true);
  assert.equal(isServiceOutput('[backend] healthy'), true);
  assert.equal(isServiceOutput('[converter] starting'), true);
  assert.equal(isServiceOutput('[main] download-document: начато'), false);
  assert.equal(isServiceOutput(undefined), false);
});
