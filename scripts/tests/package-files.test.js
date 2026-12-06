const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const КОРЕНЬ = path.join(__dirname, '..', '..');
const ФРОНТ = path.join(КОРЕНЬ, 'electron-app');
const config = require('../../package.json');

/**
 * Локальные модули, которые файл тянет через import/require. Источники —
 * TypeScript, а в установщик идут скомпилированные рядом `.js`.
 */
function местныеЗависимости(файл) {
  const текст = fs.readFileSync(path.join(ФРОНТ, файл), 'utf8');
  const найдено = new Set();
  for (const выражение of [
    /require\(['"]\.\/([\w.-]+)['"]\)/g,
    /from\s+['"]\.\/([\w.-]+)['"]/g,
  ]) {
    for (const m of текст.matchAll(выражение)) {
      const имя = m[1].replace(/\.(ts|js)$/, '');
      // Описания типов (.d.ts) в сборку не превращаются: их нечего упаковывать.
      if (fs.existsSync(path.join(ФРОНТ, `${имя}.ts`))) найдено.add(`${имя}.ts`);
    }
  }
  return найдено;
}

/** Обход графа зависимостей от точек входа main-процесса. */
function всеМодулиMain() {
  const очередь = ['main.ts', 'preload.ts'];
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

/** Файлы `electron-app/*.js`, перечисленные в сборке установщика. */
function вСписке() {
  return new Set(
    config.build.files
      .filter((шаблон) => /^electron-app\/[\w.-]+\.js$/.test(шаблон))
      .map((шаблон) => шаблон.replace('electron-app/', '')),
  );
}

test('каждый модуль main-процесса попадает в установщик', () => {
  // electron-builder перечисляет файлы поимённо и НЕ идёт по require: модуль,
  // забытый в списке, обнаруживается только падением установленной программы.
  const список = вСписке();
  const пропущены = [...всеМодулиMain()]
    .map((файл) => файл.replace(/\.ts$/, '.js'))
    .filter((файл) => !список.has(файл));
  assert.deepEqual(пропущены, [], `не попадут в сборку: ${пропущены.join(', ')}`);
});

test('в списке нет файлов без источника на диске', () => {
  const нет = [...вСписке()].filter(
    (файл) => !fs.existsSync(path.join(ФРОНТ, файл.replace(/\.js$/, '.ts'))),
  );
  assert.deepEqual(нет, []);
});

test('карты кода в установщик не идут: они нужны только при разборе падений', () => {
  for (const шаблон of ['!electron-app/build/**/*.map', '!electron-app/*.js.map']) {
    assert.ok(config.build.files.includes(шаблон), `добавьте исключение ${шаблон}`);
  }
});

test('точка входа приложения указывает на собранный main', () => {
  assert.equal(config.main, 'electron-app/main.js');
  assert.ok(
    fs.existsSync(path.join(ФРОНТ, 'main.ts')),
    'источник main.ts должен лежать рядом: .js получается сборкой',
  );
});
