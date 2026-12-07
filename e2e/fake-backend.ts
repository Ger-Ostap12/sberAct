// Фейковый бэкенд для сквозного теста: отвечает теми же кодами и тем же
// конвертом отказа, что и настоящий (см. README, раздел «API бэкенда»).
// Иначе тест проверяет не приложение, а собственную выдумку.
import http from 'node:http';

export const PORT = 8000;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const РАЗБОР = {
  documentType: 'rtk_application',
  confidence: 1,
  entityType: 'individual',
  documentCategory: 'bankruptcy',
  applicationKind: 'rtk',
  debtorStatusHint: null,
  fields: {
    applicantName: 'Иванов Иван Иванович',
    debtorName: 'Иванов Иван Иванович',
    caseNumber: 'А53-1111/2026',
    courtName: 'Арбитражный суд Ростовской области',
    creditorName: 'ПАО Сбербанк',
    judge: 'Петров П.П.',
    totalDebt: '100000',
    principalDebt: '90000',
  },
  obligations: [],
  collaterals: [],
  thirdParties: [],
  debtors: [],
  rawText: 'Заявление о включении в реестр требований кредиторов',
  metadata: { pageCount: 1, wordCount: 10, language: 'ru' },
};

function отказ(
  ответ: http.ServerResponse,
  код: number,
  данные: { code: string; message: string; hint: string },
) {
  const { code, message, hint } = данные;
  ответ.writeHead(код, { 'Content-Type': 'application/json; charset=utf-8' });
  ответ.end(
    JSON.stringify({
      detail: { code, message, hint, incidentId: 'e2e-' + код },
    }),
  );
}

function json(ответ: http.ServerResponse, тело: unknown, код = 200) {
  ответ.writeHead(код, { 'Content-Type': 'application/json; charset=utf-8' });
  ответ.end(JSON.stringify(тело));
}

/** Что фейк отвечает на разбор: сценарий теста меняет это между прогонами. */
export interface Настройки {
  разбор: Record<string, unknown>;
  /** Отказ вместо разбора: код HTTP и конверт `detail`, как у настоящего. */
  отказАнализа: { код: number; code: string; message: string; hint: string } | null;
}

/** Поднимает фейк и возвращает его вместе с журналом обращений. */
export function startFakeBackend(): Promise<{
  запросы: string[];
  настройки: Настройки;
  stop: () => Promise<void>;
}> {
  const запросы: string[] = [];
  const настройки: Настройки = { разбор: РАЗБОР, отказАнализа: null };
  const сервер = http.createServer((запрос, ответ) => {
    const путь = (запрос.url || '').split('?')[0];
    запросы.push(запрос.method + ' ' + путь);

    if (путь === '/health') return json(ответ, { status: 'healthy', components: {} });
    if (путь === '/') return json(ответ, { message: 'fake', status: 'running' });
    if (путь === '/templates') {
      return json(ответ, [
        {
          id: 'rtk_single_obligation',
          name: 'Решение о включении в РТК',
          category: 'РТК',
          fields: [],
        },
      ]);
    }
    if (путь === '/banks') {
      // Форма ждёт ровно тот состав, что отдаёт реестр бэкенда: display и aliases
      // обязательны — без них подбор банка падает на `aliases.some`.
      return json(ответ, [
        {
          display: 'ПАО Сбербанк',
          inn: '7707083893',
          ogrn: '1027700132195',
          address: 'г. Москва, ул. Вавилова, д. 19',
          aliases: ['сбербанк', 'пао сбербанк'],
        },
      ]);
    }
    if (путь === '/guardianship') return json(ответ, []);
    if (путь === '/download-paths') return json(ответ, { success: true, paths: [] });
    if (путь === '/diagnostics') return json(ответ, { events: [], pythonVersion: '3.12.6' });
    if (путь.startsWith('/llm/'))
      return json(ответ, { state: 'idle', server: {}, checksDisabled: true });
    if (путь === '/journal') return json(ответ, { written: 0, path: 'e2e' });

    if (путь === '/analyze-document' || путь === '/analyze-text') {
      запрос.resume();
      запрос.on('end', () => {
        const сбой = настройки.отказАнализа;
        if (сбой) {
          const { код, ...конверт } = сбой;
          return отказ(ответ, код, конверт);
        }
        return json(ответ, { success: true, data: настройки.разбор });
      });
      return undefined;
    }

    if (путь === '/generate-document') {
      запрос.resume();
      запрос.on('end', () =>
        json(ответ, {
          success: true,
          document_id: 'e2e-doc-1',
          file_path: 'e2e/generated/e2e-doc-1.docx',
        }),
      );
      return undefined;
    }

    if (путь.startsWith('/download-document/')) {
      ответ.writeHead(200, { 'Content-Type': DOCX });
      return ответ.end(Buffer.from('PK\u0003\u0004e2e'));
    }

    return отказ(ответ, 404, {
      code: 'NOT_FOUND',
      message: 'Ручка не найдена.',
      hint: 'Проверьте адрес запроса.',
    });
  });

  return new Promise((resolve) => {
    сервер.listen(PORT, '127.0.0.1', () =>
      resolve({
        запросы,
        настройки,
        stop: () => new Promise((готово) => сервер.close(готово)),
      }),
    );
  });
}
