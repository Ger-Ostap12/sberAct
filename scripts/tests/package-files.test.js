const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const КОРЕНЬ = path.join(__dirname, '..', '..');
const ФРОНТ = path.join(КОРЕНЬ, 'electron-app');
const config = require('../../package.json');

/**
 * Локальные модули, которые файл тянет через import/require. Источники —
 * TypeScript, а в установщик идут скомпилированные рядом `.js`. Пути могут
 * вести в подпапки (`./main/window`) и наружу (`../ipcTyped`) — модули
 * main-процесса лежат двумя уровнями.
 */
function местныеЗависимости(файл) {
  const текст = fs.readFileSync(path.join(ФРОНТ, файл), 'utf8');
  const папка = path.dirname(файл);
  const найдено = new Set();
  for (const выражение of [
    /require\(['"](\.[\w./-]+)['"]\)/g,
    /from\s+['"](\.[\w./-]+)['"]/g,
  ]) {
    for (const m of текст.matchAll(выражение)) {
      const путь = path
        .normalize(path.join(папка, m[1].replace(/\.(ts|js)$/, '')))
        .split(path.sep)
        .join('/');
      // Описания типов (.d.ts) в сборку не превращаются: их нечего упаковывать.
      if (fs.existsSync(path.join(ФРОНТ, `${путь}.ts`))) найдено.add(`${путь}.ts`);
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

/** Файлы `.js` main-процесса, попадающие в сборку установщика: поимённо или
 *  шаблоном папки (`electron-app/main/**\/*.js`). */
function вСписке() {
  const поимённо = new Set();
  const папки = new Set();
  for (const шаблон of config.build.files) {
    if (шаблон.startsWith('!')) continue;
    const имя = шаблон.replace(/^electron-app\//, '');
    if (/^[\w.-]+\.js$/.test(имя)) поимённо.add(имя);
    const папка = имя.match(/^([\w.-]+)\/\*\*\/\*\.js$/);
    if (папка) папки.add(папка[1]);
  }
  return {
    есть: (файл) => поимённо.has(файл) || папки.has(файл.split('/')[0]),
    поимённо,
  };
}

test('каждый модуль main-процесса попадает в установщик', () => {
  // electron-builder перечисляет файлы поимённо и НЕ идёт по require: модуль,
  // забытый в списке, обнаруживается только падением установленной программы.
  const список = вСписке();
  const пропущены = [...всеМодулиMain()]
    .map((файл) => файл.replace(/\.ts$/, '.js'))
    .filter((файл) => !список.есть(файл));
  assert.deepEqual(пропущены, [], `не попадут в сборку: ${пропущены.join(', ')}`);
});

test('модули в подпапках тоже проверяются: граф обходит ./main/*', () => {
  // Разбиение main.ts на модули (§U 5.6) сломало бы прежнюю проверку молча:
  // она смотрела только плоские `./имя`.
  const модули = всеМодулиMain();
  const вПодпапках = [...модули].filter((файл) => файл.includes('/'));
  assert.ok(вПодпапках.length > 0, 'граф зависимостей должен видеть модули main/');
});

test('в списке нет файлов без источника на диске', () => {
  const нет = [...вСписке().поимённо].filter(
    (файл) => !fs.existsSync(path.join(ФРОНТ, файл.replace(/\.js$/, '.ts'))),
  );
  assert.deepEqual(нет, []);
});

test('карты кода в установщик не идут: они нужны только при разборе падений', () => {
  for (const шаблон of [
    '!electron-app/build/**/*.map',
    '!electron-app/*.js.map',
    '!electron-app/main/**/*.js.map',
  ]) {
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
