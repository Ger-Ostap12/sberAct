// Токен доступа к бэкенду: выдаётся только когда бэкенд поднимаем мы сами.
// Чужой процесс (dev, USE_EXTERNAL_BACKEND) токена не знает и работает открыто.
import crypto from 'crypto';

const HEADER = 'X-SberAct-Token';
const ENV = 'SBERACT_API_TOKEN';

let token = '';

/** Новый токен перед запуском бэкенда; попадает в env дочернего процесса. */
function issue() {
  token = crypto.randomBytes(32).toString('hex');
  process.env[ENV] = token;
  return token;
}

function current() {
  return token;
}

/** Нашли уже запущенный бэкенд: наш токен ему неизвестен, не посылаем его. */
function clear() {
  token = '';
  delete process.env[ENV];
}

/** Заголовки запроса с токеном, если он есть. */
function headers(extra?: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = Object.assign({}, extra || {});
  if (token) result[HEADER] = token;
  return result;
}

export { HEADER, ENV, issue, current, clear, headers };
