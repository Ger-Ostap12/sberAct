const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const КОРЕНЬ = path.join(__dirname, '..', '..');
const config = require('../../package.json');

/** Локальные модули, которые файл тянет через require('./…'). */
function местныеЗависимости(файл) {
  const текст = fs.readFileSync(path.join(КОРЕНЬ, 'electron-app', файл), 'utf8');
  const найдено = new Set();
  for (const m of текст.matchAll(/require\(['"]\.\/([\w.-]+)['"]\)/g)) {
    найдено.add(m[1].endsWith('.js') ? m[1] : `${m[1]}.js`);
  }
  return найдено;
}

/** Обход графа require от точек входа main-процесса. */
function всеМодулиMain() {
  const очередь = ['main.js', 'preload.js'];
  const собрано = new Set(очередь);
  while (очередь.length) {
    for (const зависимость of местныеЗависимости(очередь.pop())) {
      if (!собрано.has(зависимость)) {
        собрано.add(зависимость);
        очередь.push(зависимость);
      }
    }
  }
  return собрано;
}

test('каждый модуль main-процесса попадает в установщик', () => {
  // electron-builder перечисляет файлы поимённо и НЕ идёт по require: модуль,
  // забытый в списке, обнаруживается только падением установленной программы.
  const вСписке = new Set(
    config.build.files
      .filter((шаблон) => /^electron-app\/[\w.-]+\.js$/.test(шаблон))
      .map((шаблон) => шаблон.replace('electron-app/', '')),
  );

  const пропущены = [...всеМодулиMain()].filter((файл) => !вСписке.has(файл));
  assert.deepEqual(пропущены, [], `не попадут в сборку: ${пропущены.join(', ')}`);
});

test('в списке нет файлов, которых больше нет на диске', () => {
  const нет = config.build.files
    .filter((шаблон) => /^electron-app\/[\w.-]+\.js$/.test(шаблон))
    .filter((шаблон) => !fs.existsSync(path.join(КОРЕНЬ, шаблон)));
  assert.deepEqual(нет, []);
});

test('карты кода в установщик не идут: они нужны только при разборе падений', () => {
  assert.ok(
    config.build.files.includes('!electron-app/build/**/*.map'),
    'добавьте исключение для *.map',
  );
});
