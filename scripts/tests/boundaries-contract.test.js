const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Правила границ фронта — это договор, а не настройка вкуса: ослабить его можно
// одной строкой в конфиге и не заметить. Тест держит договор: пирамида слоёв,
// запрет по умолчанию, фасады и обязательная причина у каждого исключения.
const КОНФИГ = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'electron-app', '.eslintrc.json'), 'utf8'),
);

const ПРАВИЛО = КОНФИГ.rules['boundaries/dependencies'];
const НАСТРОЙКИ = ПРАВИЛО[1];
const ПОЛИТИКИ = НАСТРОЙКИ.policies;
const СЛОИ = КОНФИГ.settings['boundaries/elements'].map((э) => э.type);

/** Кому слой имеет право импортировать по политике «from». */
function разрешено(слой) {
  const политика = ПОЛИТИКИ.find((п) => п.from && п.from.element && п.from.element.type === слой);
  assert.ok(политика, `нет политики для слоя ${слой}`);
  return политика.allow.to.element.types || [политика.allow.to.element.type];
}

test('по умолчанию импорт запрещён: разрешения перечисляются, а не наоборот', () => {
  assert.equal(ПРАВИЛО[0], 'error');
  assert.equal(НАСТРОЙКИ.default, 'disallow');
});

test('слои описаны все и ровно те, что есть на диске', () => {
  assert.deepEqual(СЛОИ.sort(), [
    'app',
    'entities',
    'entry',
    'features',
    'pages',
    'shared',
    'widgets',
  ]);
  const корень = path.join(__dirname, '..', '..', 'electron-app', 'src');
  for (const слой of ['app', 'pages', 'widgets', 'features', 'entities', 'shared']) {
    assert.ok(fs.existsSync(path.join(корень, слой)), `слоя ${слой} нет на диске`);
  }
  // Расформированные слои не должны оставаться в правилах: политика для
  // несуществующего слоя выглядит как разрешение и сбивает с толку.
  for (const старый of ['services', 'legacy']) {
    assert.ok(!СЛОИ.includes(старый), `слой ${старый} расформирован, уберите его из правил`);
  }
});

test('направление зависимостей — только вниз по пирамиде', () => {
  assert.deepEqual(разрешено('entry'), ['app']);
  assert.deepEqual(разрешено('app'), ['pages', 'widgets', 'features', 'entities', 'shared']);
  assert.deepEqual(разрешено('pages'), ['widgets', 'features', 'entities', 'shared']);
  assert.deepEqual(разрешено('widgets'), ['features', 'entities', 'shared']);
  assert.deepEqual(разрешено('features'), ['entities', 'shared']);
  // Сущности ссылаются друг на друга (модели), ниже — только shared.
  assert.deepEqual(разрешено('entities'), ['entities', 'shared']);
  assert.deepEqual(разрешено('shared'), ['shared']);
});

test('снаружи модуль виден только через свой index.ts', () => {
  const фасад = ПОЛИТИКИ.find(
    (п) => п.disallow && п.disallow.to.element.internalPath === '!(index.ts)',
  );
  assert.ok(фасад, 'нет запрета на импорт внутренностей чужого модуля');
  assert.deepEqual(фасад.disallow.to.element.types.sort(), [
    'app',
    'entities',
    'features',
    'pages',
    'shared',
    'widgets',
  ]);
});

test('у каждого исключения записана причина', () => {
  // Исключение без причины через месяц неотличимо от ошибки конфигурации.
  const исключения = ПОЛИТИКИ.filter((п) => {
    const откуда = п.from && п.from.element;
    return откуда && (откуда.captured || Array.isArray(откуда.types));
  });
  assert.ok(исключения.length > 0);
  for (const п of исключения) {
    assert.ok(п.message && п.message.length > 10, `исключение без причины: ${JSON.stringify(п)}`);
  }
});

test('каждый файл принадлежит слою, и неизвестных импортов нет', () => {
  assert.equal(КОНФИГ.rules['boundaries/no-unknown'], 'error');
  assert.equal(КОНФИГ.rules['boundaries/no-unknown-files'], 'error');
  // Из проверки выведены только тесты и объявления типов — в них нет кода слоя.
  for (const шаблон of ['src/setupTests.ts', 'src/shared/ipc.d.ts']) {
    assert.ok(
      КОНФИГ.settings['boundaries/ignore'].includes(шаблон),
      `${шаблон} должен быть выведен из проверки явно`,
    );
  }
});

test('относительные пути через границу модуля запрещены', () => {
  const правило = КОНФИГ.rules['no-restricted-imports'];
  assert.equal(правило[0], 'error');
  const группа = правило[1].patterns[0].group;
  assert.ok(группа.includes('../../*'), 'подъём на два уровня должен быть запрещён');
});
