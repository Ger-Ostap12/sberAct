// Резолвер импортов для ESLint: понимает алиасы слоёв (@shared, @features и
// прочие). Нужен линтеру границ — он классифицирует файл по РАЗРЕШЁННОМУ пути,
// а штатный node-резолвер про алиасы не знает.
//
// Пути берутся из tsconfig.json, чтобы не держать третий список алиасов:
// tsconfig проверяет типы, vite.config собирает, этот файл читает tsconfig.
const fs = require('fs');
const path = require('path');
const node = require('eslint-import-resolver-node');

const КОРЕНЬ = path.resolve(__dirname, '..');
const РАСШИРЕНИЯ = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.json'];

function читатьАлиасы() {
  const текст = fs.readFileSync(path.join(КОРЕНЬ, 'tsconfig.json'), 'utf8');
  // tsconfig допускает комментарии; у нас их нет, но строку с ними не теряем.
  const конфиг = JSON.parse(текст.replace(/^\s*\/\/.*$/gm, ''));
  const пути = (конфиг.compilerOptions && конфиг.compilerOptions.paths) || {};
  return Object.entries(пути).map(([шаблон, цели]) => ({
    префикс: шаблон.replace(/\/?\*$/, ''),
    цель: path.join(КОРЕНЬ, cцель(цели[0])),
  }));
}

function cцель(цель) {
  return цель.replace(/\/?\*$/, '');
}

const АЛИАСЫ = читатьАлиасы().sort((a, b) => b.префикс.length - a.префикс.length);

function найти(кандидат) {
  for (const вариант of [кандидат, ...РАСШИРЕНИЯ.map((e) => кандидат + e)]) {
    if (fs.existsSync(вариант) && fs.statSync(вариант).isFile()) return вариант;
  }
  for (const расширение of РАСШИРЕНИЯ) {
    const индекс = path.join(кандидат, 'index' + расширение);
    if (fs.existsSync(индекс)) return индекс;
  }
  return null;
}

exports.interfaceVersion = 2;

exports.resolve = function resolve(source, file, config) {
  for (const { префикс, цель } of АЛИАСЫ) {
    if (source === префикс || source.startsWith(префикс + '/')) {
      const найденный = найти(path.join(цель, source.slice(префикс.length)));
      if (найденный) return { found: true, path: найденный };
      return { found: false };
    }
  }
  // Относительные пути отдаём штатному резолверу, но со СВОИМИ расширениями:
  // по умолчанию он не знает про .ts/.tsx, и каждый `./модуль` оказывался
  // «неразрешённым» — правила границ такие импорты просто не видели.
  return node.resolve(source, file, { ...(config || {}), extensions: РАСШИРЕНИЯ });
};
