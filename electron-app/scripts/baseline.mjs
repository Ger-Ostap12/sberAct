// Замер фронта одной командой: размеры, типизация, логи, бандл, аудит.
// Цифры нужны, чтобы переезд по §U было с чем сравнивать — «стало лучше»
// без замера проверить нечем.
//
//   npm run baseline            печатает отчёт
//   npm run baseline -- --write обновляет docs/frontend-baseline.md
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ЗДЕСЬ = path.dirname(fileURLToPath(import.meta.url));
const ФРОНТ = path.resolve(ЗДЕСЬ, '..');
const КОРЕНЬ = path.resolve(ФРОНТ, '..');
const ОТЧЁТ = path.join(КОРЕНЬ, 'docs', 'frontend-baseline.md');
const ЗАМЕР = path.join(КОРЕНЬ, 'docs', 'frontend-perf.json');

const КОД = /\.(ts|tsx|js|jsx)$/;
const ТЕСТ = /(\.test\.(ts|tsx)|__tests__|__perf__|setupTests)/;
const СНАПШОТ = /__snapshots__/;

function обойти(каталог, найдено = []) {
  for (const запись of fs.readdirSync(каталог, { withFileTypes: true })) {
    const полный = path.join(каталог, запись.name);
    if (запись.isDirectory()) {
      if (запись.name === 'node_modules' || запись.name === 'build') continue;
      обойти(полный, найдено);
    } else {
      найдено.push(полный);
    }
  }
  return найдено;
}

function строк(файл) {
  return fs.readFileSync(файл, 'utf8').split('\n').length;
}

function вхождений(файл, образец) {
  const текст = fs.readFileSync(файл, 'utf8');
  return (текст.match(образец) || []).length;
}

function размеры(файлы) {
  return файлы.reduce((итог, файл) => итог + строк(файл), 0);
}

function человеку(байт) {
  if (байт >= 1024 * 1024) return (байт / 1024 / 1024).toFixed(1) + ' МБ';
  if (байт >= 1024) return Math.round(байт / 1024) + ' КБ';
  return байт + ' Б';
}

const всеФайлы = обойти(path.join(ФРОНТ, 'src')).filter((ф) => КОД.test(ф));
const снапшоты = обойти(path.join(ФРОНТ, 'src')).filter((ф) => СНАПШОТ.test(ф));
const тесты = всеФайлы.filter((ф) => ТЕСТ.test(ф));
const рабочие = всеФайлы.filter((ф) => !ТЕСТ.test(ф) && !СНАПШОТ.test(ф));

const крупнейшие = рабочие
  .map((ф) => ({ файл: path.relative(ФРОНТ, ф).replace(/\\/g, '/'), строк: строк(ф) }))
  .sort((а, б) => б.строк - а.строк)
  .slice(0, 10);

const any = рабочие.reduce((и, ф) => и + вхождений(ф, /\bas any\b|:\s*any\b|<any>/g), 0);
const игнор = рабочие.reduce((и, ф) => и + вхождений(ф, /@ts-(ignore|expect-error|nocheck)/g), 0);
const консоль = рабочие.reduce((и, ф) => и + вхождений(ф, /\bconsole\.\w+\(/g), 0);

const процессЭлектрона = ['main.ts', 'preload.ts', 'updater.ts']
  .map((имя) => path.join(ФРОНТ, имя))
  .filter((ф) => fs.existsSync(ф))
  .map((ф) => ({
    файл: path.basename(ф),
    строк: строк(ф),
    консоль: вхождений(ф, /\bconsole\.\w+\(/g),
  }));

function бандл() {
  // Vite складывает сборку в build/assets (у CRA было build/static).
  // Карты кода в счёт не берём: в установщик они не попадают.
  const каталог = path.join(ФРОНТ, 'build', 'assets');
  if (!fs.existsSync(каталог)) return null;
  const файлы = обойти(каталог).filter((ф) => !ф.endsWith('.map'));
  const байт = файлы.reduce((и, ф) => и + fs.statSync(ф).size, 0);
  return { файлов: файлы.length, байт };
}

/** Крупные куски бандла: по ним видно, что ушло в ленивую загрузку. */
function куски() {
  const каталог = path.join(ФРОНТ, 'build', 'assets');
  if (!fs.existsSync(каталог)) return [];
  return обойти(каталог)
    .filter((ф) => ф.endsWith('.js'))
    .map((ф) => ({ файл: path.basename(ф), байт: fs.statSync(ф).size }))
    .filter((к) => к.байт >= 50 * 1024)
    .sort((а, б) => б.байт - а.байт);
}

/** Замер формы из `npm run perf`: без него раздел просто не печатается. */
function замерФормы() {
  if (!fs.existsSync(ЗАМЕР)) return null;
  try {
    return JSON.parse(fs.readFileSync(ЗАМЕР, 'utf8'));
  } catch {
    return null;
  }
}

function аудит() {
  // Сеть может быть недоступна (офлайн-машина юриста) — это не повод падать.
  try {
    const вывод = execFileSync('npm', ['audit', '--json', '--audit-level=none'], {
      cwd: ФРОНТ,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: process.platform === 'win32',
    });
    const данные = JSON.parse(вывод);
    return данные.metadata?.vulnerabilities ?? null;
  } catch (ошибка) {
    try {
      const данные = JSON.parse(ошибка.stdout || '{}');
      return данные.metadata?.vulnerabilities ?? null;
    } catch {
      return null;
    }
  }
}

const уязвимости = аудит();
const пакет = бандл();

const отчёт = [];
отчёт.push('# Базовая линия фронта');
отчёт.push('');
отчёт.push('Создаётся командой `npm run baseline -- --write` в `electron-app/`.');
отчёт.push('Замер на ' + new Date().toISOString().slice(0, 10) + '.');
отчёт.push('');
отчёт.push('## Размер');
отчёт.push('');
отчёт.push('| Что | Файлов | Строк |');
отчёт.push('|---|---|---|');
отчёт.push(`| Рабочий код \`src/\` | ${рабочие.length} | ${размеры(рабочие)} |`);
отчёт.push(`| Тесты | ${тесты.length} | ${размеры(тесты)} |`);
отчёт.push(`| Снапшоты | ${снапшоты.length} | ${размеры(снапшоты)} |`);
for (const ф of процессЭлектрона) {
  отчёт.push(`| \`${ф.файл}\` | 1 | ${ф.строк} |`);
}
отчёт.push('');
отчёт.push('## Крупнейшие файлы');
отчёт.push('');
отчёт.push('| Файл | Строк |');
отчёт.push('|---|---|');
for (const ф of крупнейшие) отчёт.push(`| \`${ф.файл}\` | ${ф.строк} |`);
отчёт.push('');
отчёт.push('## Типизация и логи');
отчёт.push('');
отчёт.push('| Показатель | Значение |');
отчёт.push('|---|---|');
отчёт.push(`| \`any\` в рабочем коде | ${any} |`);
отчёт.push(`| \`@ts-ignore\` и соседи | ${игнор} |`);
отчёт.push(`| \`console.*\` в рендере | ${консоль} |`);
for (const ф of процессЭлектрона) {
  отчёт.push(`| \`console.*\` в \`${ф.файл}\` | ${ф.консоль} |`);
}
отчёт.push('');
отчёт.push('## Сборка и зависимости');
отчёт.push('');
отчёт.push('| Показатель | Значение |');
отчёт.push('|---|---|');
отчёт.push(
  пакет
    ? `| Бандл \`build/assets\` | ${человеку(пакет.байт)} в ${пакет.файлов} файлах |`
    : '| Бандл | не собран (`npm run build`) |',
);
отчёт.push(
  уязвимости
    ? `| npm audit | всего ${уязвимости.total}: critical ${уязвимости.critical}, high ${уязвимости.high}, moderate ${уязвимости.moderate}, low ${уязвимости.low} |`
    : '| npm audit | недоступен (нет сети) |',
);
for (const к of куски()) {
  отчёт.push(`| кусок \`${к.файл}\` | ${человеку(к.байт)} |`);
}
const замер = замерФормы();
if (замер) {
  отчёт.push('');
  отчёт.push('## Производительность формы анализа');
  отчёт.push('');
  отчёт.push(`Замер \`npm run perf\` на эталонном заявлении, ${замер.дата}.`);
  отчёт.push('');
  отчёт.push('| Показатель | Значение |');
  отчёт.push('|---|---|');
  отчёт.push(`| Монтирование формы | ${замер.монтирование_мс} мс |`);
  отчёт.push(`| Рендеров при монтировании | ${замер.рендеров_при_монтировании} |`);
  отчёт.push(`| Символ в поле, среднее | ${замер.символ_мс_среднее} мс |`);
  отчёт.push(`| Символ в поле, худший | ${замер.символ_мс_худший} мс |`);
  отчёт.push(`| Секций на символ | ${замер.секций_на_символ} |`);
  отчёт.push(`| Принятая правка поля | ${замер.коммит_мс} мс |`);
  отчёт.push(`| Секций перерисовано на правку | ${замер.секций_на_коммит} |`);
  отчёт.push(`| Компонентов перерисовано на правку | ${замер.компонентов_на_коммит} |`);
}
отчёт.push('');
отчёт.push('Покрытие и время тестов замеряются отдельно: `npm run test:ci`.');
отчёт.push('');

const текст = отчёт.join('\n');
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(ОТЧЁТ), { recursive: true });
  fs.writeFileSync(ОТЧЁТ, текст, 'utf8');
  process.stdout.write('Записано: ' + path.relative(КОРЕНЬ, ОТЧЁТ) + '\n');
} else {
  process.stdout.write(текст);
}
