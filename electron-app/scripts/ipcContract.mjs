// Таблица каналов IPC из единственного описания контракта — `src/shared/ipc.d.ts`.
// Документ собирается, а не пишется руками: описание меняют часто, и
// переписанный вручную список начинает врать на второй правке.
//
//   node scripts/ipcContract.mjs            печатает документ
//   node scripts/ipcContract.mjs --write    пишет docs/ipc-contract.md
//   node scripts/ipcContract.mjs --check    падает, если документ отстал
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ФРОНТ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const КОРЕНЬ = path.resolve(ФРОНТ, '..');
export const ДОКУМЕНТ = path.join(КОРЕНЬ, 'docs', 'ipc-contract.md');

const КОНТРАКТ = path.join(ФРОНТ, 'src', 'shared', 'ipc.d.ts');

/** Содержимое одного интерфейса контракта. */
function интерфейс(текст, имя) {
  const начало = текст.indexOf(`export interface ${имя} {`);
  if (начало < 0) throw new Error(`В контракте нет интерфейса ${имя}`);
  const открыт = текст.indexOf('{', начало);
  let глубина = 0;
  for (let i = открыт; i < текст.length; i++) {
    if (текст[i] === '{') глубина += 1;
    if (текст[i] === '}') {
      глубина -= 1;
      if (глубина === 0) return текст.slice(открыт + 1, i);
    }
  }
  throw new Error(`Интерфейс ${имя} не закрыт`);
}

/** Конец записи: `;` или `}` на нулевой глубине. Нужен потому, что тип сам
 *  бывает объектом (`{ incidentId?: string }`) и обрывать по первой `}` нельзя. */
function конецЗаписи(тело, с) {
  let глубина = 0;
  let конец = с;
  while (конец < тело.length) {
    const знак = тело[конец];
    if (знак === '{') глубина += 1;
    else if (знак === '}') {
      if (глубина === 0) break;
      глубина -= 1;
    } else if (знак === ';' && глубина === 0) break;
    конец += 1;
  }
  return конец;
}

/** Строки вида `'канал': { args: [...]; result: X };` — по одной на канал. */
function каналыВызова(тело) {
  const найдено = [];
  const образец = /'([^']+)':\s*\{\s*args:\s*\[([^\]]*)\];\s*result:\s*/g;
  for (const м of тело.matchAll(образец)) {
    const с = м.index + м[0].length;
    найдено.push({
      канал: м[1],
      аргументы: м[2].trim() || '—',
      результат: тело.slice(с, конецЗаписи(тело, с)).trim(),
    });
  }
  return найдено;
}

/** Вертикальная черта внутри ячейки рвёт таблицу разметки. */
const ячейка = (текст) => текст.replace(/\|/g, '\\|');

/** Строки вида `'канал': Тип;`. Тип тоже может быть объектом. */
function каналыСобытий(тело) {
  const найдено = [];
  for (const м of тело.matchAll(/'([^']+)':\s*/g)) {
    const с = м.index + м[0].length;
    найдено.push({ канал: м[1], полезное: тело.slice(с, конецЗаписи(тело, с)).trim() });
  }
  return найдено;
}

/** Где канал обработан: модуль main-процесса и строка. */
function обработчики() {
  const карта = new Map();
  const обойти = (каталог) => {
    for (const запись of fs.readdirSync(каталог, { withFileTypes: true })) {
      const полный = path.join(каталог, запись.name);
      if (запись.isDirectory()) обойти(полный);
      else if (запись.name.endsWith('.ts')) собрать(полный);
    }
  };
  const собрать = (файл) => {
    const строки = fs.readFileSync(файл, 'utf8').split('\n');
    строки.forEach((строка, номер) => {
      // Регистрация идёт через типизированные обёртки `handle`/`send`
      // (`ipcTyped.ts`), прямого `ipcMain.handle` в модулях нет.
      const м = /(?:handle|send)\(\s*(?:[\w.]+,\s*)?'([^']+)'/.exec(строка);
      const канал = м && м[1];
      if (!канал || карта.has(канал)) return;
      карта.set(канал, `${path.relative(ФРОНТ, файл).replace(/\\/g, '/')}:${номер + 1}`);
    });
  };
  обойти(path.join(ФРОНТ, 'main'));
  // Обновление с флешки живёт отдельным модулем в корне фронта, а не в main/.
  for (const имя of fs.readdirSync(ФРОНТ)) {
    if (имя.endsWith('.ts') && !имя.endsWith('.d.ts')) собрать(path.join(ФРОНТ, имя));
  }
  return карта;
}

export function построить() {
  const текст = fs.readFileSync(КОНТРАКТ, 'utf8');
  const вызовы = каналыВызова(интерфейс(текст, 'IpcInvoke'));
  const события = каналыСобытий(интерфейс(текст, 'IpcEvents'));
  const где = обработчики();

  const строки = [];
  строки.push('# Контракт каналов IPC');
  строки.push('');
  строки.push('Собирается командой `npm run docs:ipc -- --write` в `electron-app/`.');
  строки.push('Источник — `electron-app/src/shared/ipc.d.ts`, руками не правится.');
  строки.push('');
  строки.push('Окно не ходит ни в сеть, ни в файловую систему: всё идёт этими');
  строки.push('каналами. Запросы к бэкенду — один канал `backend:request` с белым');
  строки.push('списком путей в main; выбранные файлы живут в main и доступны окну');
  строки.push('только по идентификатору.');
  строки.push('');
  строки.push(`## Запрос-ответ (${вызовы.length})`);
  строки.push('');
  строки.push('| Канал | Аргументы | Результат | Обработчик |');
  строки.push('|---|---|---|---|');
  for (const к of вызовы) {
    const место = где.get(к.канал) ?? 'не найден';
    строки.push(
      `| \`${к.канал}\` | \`${ячейка(к.аргументы)}\` | \`${ячейка(к.результат)}\` | \`${место}\` |`,
    );
  }
  строки.push('');
  строки.push(`## Уведомления из main в окно (${события.length})`);
  строки.push('');
  строки.push('| Канал | Полезная нагрузка |');
  строки.push('|---|---|');
  for (const к of события) строки.push(`| \`${к.канал}\` | \`${ячейка(к.полезное)}\` |`);
  строки.push('');
  строки.push('Добавил ручку в main — опиши её в `ipc.d.ts`: иначе окно её не');
  строки.push('вызовет, а этот документ отстанет (проверяет');
  строки.push('`scripts/tests/ipc-contract.test.js`).');
  строки.push('');
  return строки.join('\n');
}

// Только при запуске из командной строки: тест импортирует `построить`, и
// печатать документ при импорте нечего.
const запущенНапрямую = (process.argv[1] || '').endsWith('ipcContract.mjs');
const аргументы = process.argv.slice(2);
if (запущенНапрямую) {
  if (аргументы.includes('--write')) {
    fs.mkdirSync(path.dirname(ДОКУМЕНТ), { recursive: true });
    fs.writeFileSync(ДОКУМЕНТ, построить(), 'utf8');
    process.stdout.write('Записано: ' + path.relative(КОРЕНЬ, ДОКУМЕНТ) + '\n');
  } else if (аргументы.includes('--check')) {
    const текущий = fs.existsSync(ДОКУМЕНТ) ? fs.readFileSync(ДОКУМЕНТ, 'utf8') : '';
    if (текущий !== построить()) {
      process.stderr.write('Документ каналов отстал: npm run docs:ipc -- --write\n');
      process.exit(1);
    }
  } else {
    process.stdout.write(построить());
  }
}
