"use strict";
// Единственный канал IPC для HTTP держится на этом списке: окно не выбирает
// адрес, оно выбирает ручку из перечисленных. Чего здесь нет — не уедет.
Object.defineProperty(exports, "__esModule", { value: true });
exports.ROUTES = void 0;
exports.resolveRoute = resolveRoute;
const ID = '[A-Za-z0-9_.-]{1,64}';
const ROUTES = [
    ['GET', '/health'],
    ['GET', '/templates'],
    ['GET', '/banks'],
    ['GET', '/guardianship'],
    ['GET', '/journal'],
    ['GET', '/diagnostics'],
    ['GET', '/converter/status'],
    ['GET', '/convert/health'],
    ['GET', '/convert/profile'],
    ['GET', '/convert/settings'],
    ['GET', `/convert/status/${ID}`],
    ['GET', `/convert/log/${ID}`],
    ['GET', `/convert/download/${ID}`],
    ['GET', `/llm/hints/${ID}`],
    ['GET', `/llm/checks/${ID}`],
    ['POST', '/analyze-document'],
    ['POST', '/analyze-text'],
    ['POST', '/generate-document'],
    ['POST', '/docx-text'],
    ['POST', '/docx-apply-edits'],
    ['POST', '/journal'],
    ['POST', '/converter/start'],
    ['POST', '/converter/stop'],
    ['POST', '/convert/analyze'],
    ['POST', '/convert/scan'],
    ['POST', '/convert/native'],
    ['POST', '/convert/warmup'],
    ['POST', '/convert/settings'],
    ['POST', `/convert/cancel/${ID}`],
    ['POST', `/convert/polish/${ID}`],
    ['POST', '/llm/warmup'],
    ['POST', '/llm/hints'],
    ['DELETE', `/llm/hints/${ID}`],
    ['DELETE', `/llm/checks/${ID}`],
];
exports.ROUTES = ROUTES;
const ALLOWED = ROUTES.map(([method, pattern]) => ({
    method,
    pattern: new RegExp(`^${pattern}$`),
}));
/** Только эти параметры запроса имеют смысл; остальные отбрасываем. */
const QUERY_KEYS = new Set(['tail']);
/**
 * Путь и строку запроса возвращает только для разрешённой пары метод+путь.
 * Всё сомнительное — отказ: проверяем до всякой сети.
 */
function resolveRoute(method, pathname, query) {
    if (typeof method !== 'string' || typeof pathname !== 'string')
        return null;
    const verb = method.toUpperCase();
    // Путь ищем буквальным: никаких `..`, протоколов и чужих хостов.
    if (!pathname.startsWith('/') || pathname.includes('..') || pathname.includes('//'))
        return null;
    if (!ALLOWED.some((route) => route.method === verb && route.pattern.test(pathname)))
        return null;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query || {})) {
        if (QUERY_KEYS.has(key) && value !== undefined && value !== null) {
            search.set(key, String(value));
        }
    }
    const tail = search.toString();
    return { method: verb, path: tail ? `${pathname}?${tail}` : pathname };
}
//# sourceMappingURL=backendRoutes.js.map