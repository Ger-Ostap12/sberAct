const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveRoute, ROUTES } = require('../../electron-app/backendRoutes');
const { createBackendHttp } = require('../../electron-app/backendHttp');

test('разрешённые ручки проходят, параметр пути подставляется', () => {
  assert.deepEqual(resolveRoute('GET', '/banks'), { method: 'GET', path: '/banks' });
  assert.deepEqual(resolveRoute('get', '/convert/status/0f9a2b'), {
    method: 'GET',
    path: '/convert/status/0f9a2b',
  });
  assert.deepEqual(resolveRoute('DELETE', '/llm/hints/abc'), {
    method: 'DELETE',
    path: '/llm/hints/abc',
  });
});

test('чужой путь, чужой метод и попытка выйти из списка отклоняются', () => {
  const refused = [
    ['GET', '/'],
    ['GET', '/docs'],
    ['GET', '/openapi.json'],
    ['GET', '/banks/../../etc/passwd'],
    ['GET', '/convert/status/../../journal'],
    ['GET', '//evil.example.com/banks'],
    ['GET', 'http://evil.example.com/banks'],
    ['GET', 'banks'],
    ['POST', '/banks'],
    ['DELETE', '/journal'],
    ['PUT', '/journal'],
    ['GET', '/convert/status/'],
    ['GET', '/convert/status/a/b'],
  ];
  for (const [method, path] of refused) {
    assert.equal(resolveRoute(method, path), null, `${method} ${path} должен быть отклонён`);
  }
  for (const bad of [undefined, null, 42, {}, []]) {
    assert.equal(resolveRoute('GET', bad), null);
    assert.equal(resolveRoute(bad, '/banks'), null);
  }
});

test('из строки запроса остаётся только известный параметр', () => {
  assert.equal(
    resolveRoute('GET', '/convert/log/abc', { tail: 50 }).path,
    '/convert/log/abc?tail=50',
  );
  assert.equal(resolveRoute('GET', '/convert/log/abc', { token: 'x' }).path, '/convert/log/abc');
  assert.equal(resolveRoute('GET', '/banks', { tail: undefined }).path, '/banks');
});

test('ручки объявлены единожды', () => {
  const keys = ROUTES.map(([method, path]) => `${method} ${path}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('неразрешённый запрос до сети не доходит', async () => {
  const calls = [];
  const http = createBackendHttp({
    base: 'http://127.0.0.1:8000',
    fetch: async (url) => {
      calls.push(url);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });

  await assert.rejects(() => http.request({ method: 'GET', path: '/openapi.json' }), /не разрешён/);
  assert.deepEqual(calls, []);
});

test('токен добавляет main, окно его не видит', async () => {
  const seen = [];
  const http = createBackendHttp({
    base: 'http://127.0.0.1:8000',
    tokenHeaders: () => ({ 'X-SberAct-Token': 'секрет' }),
    fetch: async (url, init) => {
      seen.push({ url, headers: init.headers });
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const answer = await http.request({ method: 'GET', path: '/health' });
  assert.equal(answer.status, 200);
  assert.equal(new TextDecoder().decode(answer.bytes), '{"ok":true}');
  assert.equal(seen[0].url, 'http://127.0.0.1:8000/health');
  assert.equal(seen[0].headers['X-SberAct-Token'], 'секрет');
});

test('отказ бэкенда доезжает до окна как ответ, а не как исключение', async () => {
  const http = createBackendHttp({
    base: 'http://127.0.0.1:8000',
    fetch: async () =>
      new Response('{"detail":"нет"}', {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
  });

  const answer = await http.request({ method: 'GET', path: '/convert/health' });
  assert.equal(answer.status, 503);
  assert.equal(new TextDecoder().decode(answer.bytes), '{"detail":"нет"}');
});

test('сетевой сбой повторяется только там, где повтор не создаёт вторую работу', async () => {
  function flaky() {
    const calls = [];
    return {
      calls,
      fetch: async (url) => {
        calls.push(url);
        throw new Error('ECONNREFUSED');
      },
    };
  }

  const get = flaky();
  await assert.rejects(() =>
    createBackendHttp({ base: 'http://b', fetch: get.fetch }).request({
      method: 'GET',
      path: '/health',
    }),
  );
  assert.equal(get.calls.length, 2, 'GET повторяем');

  const scan = flaky();
  await assert.rejects(() =>
    createBackendHttp({ base: 'http://b', fetch: scan.fetch }).request({
      method: 'POST',
      path: '/convert/scan',
      body: { kind: 'multipart', fields: [], files: [] },
    }),
  );
  assert.equal(scan.calls.length, 1, 'конвертация без ключа идемпотентности — одна попытка');

  const scanKeyed = flaky();
  await assert.rejects(() =>
    createBackendHttp({ base: 'http://b', fetch: scanKeyed.fetch }).request({
      method: 'POST',
      path: '/convert/scan',
      idempotent: true,
      body: { kind: 'multipart', fields: [['job_key', 'k1']], files: [] },
    }),
  );
  assert.equal(scanKeyed.calls.length, 2, 'с ключом повтор безопасен');
});

test('тело запроса собирается из описания, а не из объектов окна', async () => {
  let sent;
  const http = createBackendHttp({
    base: 'http://b',
    fetch: async (url, init) => {
      sent = init;
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });

  await http.request({
    method: 'POST',
    path: '/generate-document',
    body: { kind: 'json', value: { template_type: 'act' } },
  });
  assert.equal(sent.headers['Content-Type'], 'application/json');
  assert.equal(sent.body, '{"template_type":"act"}');

  await http.request({
    method: 'POST',
    path: '/convert/scan',
    body: {
      kind: 'multipart',
      fields: [['dpi', '300']],
      files: [
        { field: 'file', name: 'скан.pdf', type: 'application/pdf', bytes: new Uint8Array([1, 2]) },
      ],
    },
  });
  assert.ok(sent.body instanceof FormData);
  assert.equal(sent.body.get('dpi'), '300');
  assert.equal(sent.body.get('file').name, 'скан.pdf');
  assert.equal(sent.body.get('file').type, 'application/pdf');
});
