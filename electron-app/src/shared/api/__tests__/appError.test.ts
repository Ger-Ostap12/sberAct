import {
  AppError,
  networkError,
  OFFLINE_TEXT,
  responseError,
  toAppError,
  toAppFailure,
} from '../appError';

// Формы входа сняты с живого конвертера (проверка 29.10): структурный detail
// у отказов конвертации, строковый detail у 404, отсутствие detail на 500.

describe('toAppFailure — структурный detail из текста ошибки preload', () => {
  const body = JSON.stringify({
    detail: {
      code: 'NOT_A_PDF',
      message: 'Файл не является PDF-документом.',
      hint: 'Проверьте, что выбран именно PDF.',
      detail: "нет заголовка %PDF: b'this is '",
    },
  });

  it('достаёт message, hint, code и техническую подробность', () => {
    const f = toAppFailure(new Error(`HTTP 400: ${body}`));
    expect(f.userMessage).toBe('Файл не является PDF-документом.');
    expect(f.hint).toBe('Проверьте, что выбран именно PDF.');
    expect(f.code).toBe('NOT_A_PDF');
    expect(f.detail).toBe("нет заголовка %PDF: b'this is '");
    expect(f.status).toBe(400);
    expect(f.kind).toBe('converter');
  });

  it('не отдаёт «[object Object]» — именно от этого всё и затевалось', () => {
    const f = toAppFailure(new Error(`HTTP 400: ${body}`));
    expect(f.userMessage).not.toContain('[object Object]');
    expect(f.userMessage).not.toMatch(/^HTTP /);
  });
});

describe('toAppFailure — остальные формы ответа', () => {
  it('строковый detail (404 отмены несуществующей задачи)', () => {
    const f = toAppFailure(new Error('HTTP 404: {"detail": "Задача не найдена."}'));
    expect(f.userMessage).toBe('Задача не найдена.');
    expect(f.kind).toBe('backend');
    expect(f.status).toBe(404);
  });

  it('410: результат уже удалён', () => {
    const f = toAppFailure(new Error('HTTP 410: {"detail": "Файл удалён."}'));
    expect(f.kind).toBe('backend');
  });

  it('500 без detail — подпись запроса плюс код, тело уходит в detail', () => {
    const f = toAppFailure(
      new Error('HTTP 500: <html>Internal Error</html>'),
      'Конвертация не удалась',
    );
    expect(f.userMessage).toContain('Конвертация не удалась');
    expect(f.userMessage).not.toContain('500');
    expect(f.status).toBe(500);
    expect(f.kind).toBe('backend');
    expect(f.detail).toContain('Internal Error');
  });

  it('отказ с пустым телом', () => {
    const f = toAppFailure(new Error('HTTP 413: '), 'Файл не принят');
    expect(f.userMessage).toContain('Файл слишком большой');
    expect(f.status).toBe(413);
    expect(f.kind).toBe('backend');
  });

  it('короткий текст вместо JSON — это объяснение бэкенда, его не теряем', () => {
    // Регрессия: прокси отвечает 502 с текстом «Конвертер не запущен», и это
    // единственный след причины.
    const f = toAppFailure(new Error('HTTP 502: Конвертер не запущен'), 'Запрос /banks не удался');
    expect(f.userMessage).not.toContain('502');
    expect(f.status).toBe(502);
    expect(f.userMessage).toContain('Конвертер не запущен');
  });

  it('HTML от прокси наружу не показывается', () => {
    const f = toAppFailure(
      new Error('HTTP 500: <html><body>nginx</body></html>'),
      'Запрос не удался',
    );
    expect(f.userMessage).not.toContain('<html>');
    expect(f.hint).toContain('Подробности');
  });

  it('битый JSON в теле не ломает разбор', () => {
    const f = toAppFailure(new Error('HTTP 400: {не json'), 'Запрос не удался');
    expect(f.userMessage).toBe('Запрос не удался');
    expect(f.status).toBe(400);
  });
});

describe('toAppFailure — сетевые сбои', () => {
  it.each([
    ['Failed to fetch', 'браузерный fetch'],
    ['All backend hosts failed', 'preload перебрал хосты'],
    ['Backend недоступен', 'webApi'],
    ['NetworkError when attempting to fetch resource.', 'firefox'],
    ['net::ERR_CONNECTION_REFUSED', 'chromium'],
  ])('«%s» заменяется на внятный текст (%s)', (message) => {
    const f = toAppFailure(new TypeError(message));
    expect(f.userMessage).toBe(OFFLINE_TEXT);
    expect(f.kind).toBe('network');
    expect(f.detail).toBe(message);
  });
});

describe('toAppFailure — вход не от сети', () => {
  it('обычная ошибка проходит как есть', () => {
    const f = toAppFailure(new Error('Конвертер не установлен'));
    expect(f.userMessage).toBe('Конвертер не установлен');
    expect(f.kind).toBe('unknown');
  });

  it('строка (ошибка из IPC) проходит как есть', () => {
    const f = toAppFailure('Конвертер недоступен');
    expect(f.userMessage).toBe('Конвертер недоступен');
  });

  it('undefined и пустая строка дают fallback', () => {
    expect(toAppFailure(undefined, 'Ошибка конвертации').userMessage).toBe('Ошибка конвертации');
    expect(toAppFailure('', 'Ошибка конвертации').userMessage).toBe('Ошибка конвертации');
  });

  it('уже разобранный отказ не разбирается второй раз', () => {
    const once = responseError(
      400,
      JSON.stringify({
        detail: { code: 'PDF_ENCRYPTED', message: 'PDF защищён паролем.', hint: 'Снимите пароль.' },
      }),
    );
    const twice = toAppFailure(once);
    expect(twice.userMessage).toBe('PDF защищён паролем.');
    expect(twice.hint).toBe('Снимите пароль.');
    expect(twice.code).toBe('PDF_ENCRYPTED');
  });
});

describe('responseError — сторона, которая держит ответ в руках', () => {
  it('Error.message — текст для пользователя, поля разобраны', () => {
    const e = responseError(
      400,
      JSON.stringify({
        detail: {
          code: 'PDF_CORRUPTED',
          message: 'PDF повреждён.',
          hint: 'Откройте файл в Acrobat.',
        },
      }),
    );
    expect(e).toBeInstanceOf(AppError);
    expect(e.message).toBe('PDF повреждён.');
    expect(e.userMessage).toBe('PDF повреждён.');
    expect(e.failure.code).toBe('PDF_CORRUPTED');
    expect(e.failure.hint).toBe('Откройте файл в Acrobat.');
    expect(e.kind).toBe('converter');
  });
});

describe('вид отказа', () => {
  it('отказ схемы бэкенда — validation', () => {
    const f = toAppFailure(
      new Error(
        'HTTP 422: ' + JSON.stringify({ detail: [{ loc: ['body'], msg: 'field required' }] }),
      ),
    );
    expect(f.kind).toBe('validation');
    expect(f.code).toBe('INVALID_REQUEST');
    expect(f.userMessage).toContain('обязательных полей');
  });

  it('файловый отказ — fs, даже если пришёл внутри ответа бэкенда', () => {
    const f = toAppFailure(
      new Error(
        'HTTP 500: ' + JSON.stringify({ detail: { message: 'EACCES: permission denied' } }),
      ),
    );
    expect(f.kind).toBe('fs');
    expect(f.code).toBe('ACCESS_DENIED');
  });

  it('локальный файловый отказ без участия сети — fs', () => {
    expect(toAppFailure(new Error('ENOENT: no such file')).kind).toBe('fs');
    expect(toAppFailure(new Error('ENOSPC: no space left on device')).kind).toBe('fs');
  });

  it('код конвертера — converter, остальные ответы живого бэкенда — backend', () => {
    expect(
      toAppFailure(new Error('HTTP 409: ' + JSON.stringify({ detail: { code: 'CANCELLED' } })))
        .kind,
    ).toBe('converter');
    expect(toAppFailure(new Error('HTTP 503: Конвертер не запущен')).kind).toBe('backend');
  });

  it('networkError не выдумывает причину', () => {
    const e = networkError(new TypeError('Failed to fetch'));
    expect(e.kind).toBe('network');
    expect(e.userMessage).toBe(OFFLINE_TEXT);
    expect(e.failure.detail).toBe('Failed to fetch');
  });

  it('toAppError не оборачивает AppError второй раз', () => {
    const once = networkError();
    expect(toAppError(once)).toBe(once);
  });

  it('404 узнаётся по статусу: по нему интерфейс перестаёт опрашивать задачу', () => {
    const f = toAppFailure(new Error('HTTP 404: {"detail": "Задача не найдена."}'));
    expect(f.status).toBe(404);
  });
});

describe('единый формат диагностики', () => {
  it('сохраняет номер сбоя и подсказку сервера', () => {
    const failure = toAppFailure(
      new Error(
        'HTTP 422: ' +
          JSON.stringify({
            detail: {
              code: 'TEMPLATES_UNAVAILABLE',
              message: 'Нет шаблона определения о принятии.',
              hint: 'Добавьте шаблон.',
              incidentId: 'case-12345678',
            },
          }),
      ),
    );
    expect(failure.userMessage).toBe('Нет шаблона определения о принятии.');
    expect(failure.hint).toBe('Добавьте шаблон.');
    expect(failure.incidentId).toBe('case-12345678');
  });
  it('старый формат IPC не показывает HTTP пользователю', () => {
    const failure = toAppFailure(new Error('HTTP error! status: 500'));
    expect(failure.userMessage).not.toContain('HTTP');
    expect(failure.status).toBe(500);
  });
  it('не выдумывает причину неизвестного сбоя', () => {
    const failure = toAppFailure(
      new Error('TypeError: internal secret'),
      'Не удалось сохранить документ.',
    );
    expect(failure.userMessage).toBe('Не удалось сохранить документ.');
    expect(failure.detail).toContain('internal secret');
  });
});

it('технический текст HTTP из preload остаётся в диагностике, а не в сообщении', () => {
  const error = toAppFailure(
    new Error('HTTP 500: {"detail":"Internal Server Error"}'),
    'Не удалось сформировать документы.',
  );
  expect(error.userMessage).toBe('Не удалось сформировать документы.');
  expect(error.detail).toBe('Internal Server Error');
});
