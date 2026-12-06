"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ENV = exports.HEADER = void 0;
exports.issue = issue;
exports.current = current;
exports.clear = clear;
exports.headers = headers;
// Токен доступа к бэкенду: выдаётся только когда бэкенд поднимаем мы сами.
// Чужой процесс (dev, USE_EXTERNAL_BACKEND) токена не знает и работает открыто.
const crypto_1 = __importDefault(require("crypto"));
const HEADER = 'X-SberAct-Token';
exports.HEADER = HEADER;
const ENV = 'SBERACT_API_TOKEN';
exports.ENV = ENV;
let token = '';
/** Новый токен перед запуском бэкенда; попадает в env дочернего процесса. */
function issue() {
    token = crypto_1.default.randomBytes(32).toString('hex');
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
function headers(extra) {
    const result = Object.assign({}, extra || {});
    if (token)
        result[HEADER] = token;
    return result;
}
//# sourceMappingURL=apiToken.js.map