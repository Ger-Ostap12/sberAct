# Контракт каналов IPC

Собирается командой `npm run docs:ipc -- --write` в `electron-app/`.
Источник — `electron-app/src/shared/ipc.d.ts`, руками не правится.

Окно не ходит ни в сеть, ни в файловую систему: всё идёт этими
каналами. Запросы к бэкенду — один канал `backend:request` с белым
списком путей в main; выбранные файлы живут в main и доступны окну
только по идентификатору.

## Запрос-ответ (23)

| Канал | Аргументы | Результат | Обработчик |
|---|---|---|---|
| `select-file` | `—` | `PickedFile \| null` | `main/ipc/files.ts:12` |
| `save-file` | `defaultName: string` | `string \| null` | `main/ipc/files.ts:31` |
| `file:read` | `id: string` | `Uint8Array` | `main/ipc/files.ts:29` |
| `backend:request` | `request: BackendRequest` | `BackendAnswer` | `main/ipc/backend.ts:9` |
| `get-extracted-data` | `—` | `unknown` | `main/ipc/documents.ts:42` |
| `set-extracted-data` | `data: unknown` | `boolean` | `main/ipc/documents.ts:48` |
| `download-document` | `documentId: string` | `DownloadOutcome` | `main/ipc/documents.ts:56` |
| `download-all-documents` | `data: unknown` | `DownloadOutcome` | `main/ipc/documents.ts:116` |
| `get-download-paths` | `—` | `unknown` | `main/ipc/documents.ts:192` |
| `diagnostics:record` | `entry: DiagnosticEntry` | `{ incidentId?: string } \| void` | `main/journal.ts:134` |
| `diagnostics:snapshot` | `—` | `DiagnosticsSnapshot` | `main/journal.ts:138` |
| `diagnostics:save` | `text: string` | `SaveOutcome` | `main/journal.ts:174` |
| `diagnostics:copy` | `text: string` | `SaveOutcome` | `main/journal.ts:166` |
| `converter:start` | `—` | `ConverterOutcome` | `main/converter.ts:86` |
| `converter:stop` | `—` | `ConverterOutcome` | `main/converter.ts:98` |
| `converter:status` | `—` | `ConverterOutcome` | `main/converter.ts:103` |
| `toggle-devtools` | `—` | `{ opened: boolean }` | `main/window.ts:39` |
| `app:get-version` | `—` | `string` | `main/ipc/documents.ts:46` |
| `update:pick-source` | `—` | `UpdateOutcome` | `updater.ts:288` |
| `update:auto-detect` | `—` | `UpdateOutcome` | `updater.ts:300` |
| `update:check` | `chosenPath?: string` | `unknown` | `updater.ts:316` |
| `update:download` | `—` | `UpdateOutcome` | `updater.ts:410` |
| `update:apply` | `opts?: unknown` | `UpdateOutcome` | `updater.ts:428` |

## Уведомления из main в окно (4)

| Канал | Полезная нагрузка |
|---|---|
| `diagnostic:event` | `DiagnosticEntry` |
| `update:progress` | `unknown` |
| `update:converter-progress` | `{ done: number; total: number }` |
| `update:error` | `unknown` |

Добавил ручку в main — опиши её в `ipc.d.ts`: иначе окно её не
вызовет, а этот документ отстанет (проверяет
`scripts/tests/ipc-contract.test.js`).
