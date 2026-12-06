/**
 * Контракт каналов между main, preload и окном. Единственное описание: его
 * видят все три стороны, поэтому расхождение ловит компилятор, а не юрист.
 */

/** Файл, выбранный системным диалогом: путь остаётся в main. */
export interface PickedFile {
  id: string;
  name: string;
}

/** Описание запроса к бэкенду. Тело раскладывается на поля и байты: через IPC
 *  ни FormData, ни Blob не ходят. */
export type BackendBody =
  | { kind: 'none' }
  | { kind: 'json'; value: unknown }
  | {
      kind: 'form' | 'multipart';
      fields?: [string, string][] | undefined;
      files?:
        | {
            field: string;
            name?: string | undefined;
            type?: string | undefined;
            bytes: Uint8Array;
          }[]
        | undefined;
    };

export interface BackendRequest {
  path: string;
  method: string;
  query?: Record<string, string> | undefined;
  body?: BackendBody | undefined;
  /** Повтор безопасен (ключ идемпотентности задачи). */
  idempotent?: boolean | undefined;
}

/** Ответ отдаётся КАК ЕСТЬ: разбор отказа живёт на стороне окна. */
export interface BackendAnswer {
  status: number;
  headers: Record<string, string>;
  bytes: Uint8Array;
}

export interface DiagnosticEntry {
  time?: string | undefined;
  component?: string | undefined;
  level?: string | undefined;
  code?: string | undefined;
  message?: string | undefined;
  incidentId?: string | undefined;
  operation?: string | undefined;
  hint?: string | undefined;
}

export interface DiagnosticsSnapshot {
  events?: DiagnosticEntry[] | undefined;
  report?: string | undefined;
}

export interface SaveOutcome {
  saved?: boolean | undefined;
  copied?: boolean | undefined;
  path?: string | undefined;
  error?: string | undefined;
  code?: string | undefined;
  hint?: string | undefined;
  incidentId?: string | undefined;
}

export interface DownloadOutcome {
  success: boolean;
  filePath?: string | undefined;
  error?: string | undefined;
  code?: string | undefined;
  hint?: string | undefined;
  incidentId?: string | undefined;
}

export interface ConverterOutcome {
  ok?: boolean | undefined;
  running?: boolean | undefined;
  healthy?: boolean | undefined;
  error?: string | undefined;
  code?: string | undefined;
  hint?: string | undefined;
  incidentId?: string | undefined;
}

export interface UpdateOutcome {
  ok: boolean;
  error?: string | undefined;
  path?: string | null | undefined;
  restarting?: boolean | undefined;
}

/**
 * Каналы «запрос-ответ» (`ipcRenderer.invoke` ↔ `ipcMain.handle`).
 * Добавил ручку в main — опиши её здесь, иначе окно её не вызовет.
 */
export interface IpcInvoke {
  'select-file': { args: []; result: PickedFile | null };
  'save-file': { args: [defaultName: string]; result: string | null };
  'file:read': { args: [id: string]; result: Uint8Array };
  'backend:request': { args: [request: BackendRequest]; result: BackendAnswer };
  'get-extracted-data': { args: []; result: unknown };
  'set-extracted-data': { args: [data: unknown]; result: boolean };
  'download-document': { args: [documentId: string]; result: DownloadOutcome };
  'download-all-documents': { args: [data: unknown]; result: DownloadOutcome };
  'get-download-paths': { args: []; result: unknown };
  'diagnostics:record': { args: [entry: DiagnosticEntry]; result: { incidentId?: string } | void };
  'diagnostics:snapshot': { args: []; result: DiagnosticsSnapshot };
  'diagnostics:save': { args: [text: string]; result: SaveOutcome };
  'diagnostics:copy': { args: [text: string]; result: SaveOutcome };
  'converter:start': { args: []; result: ConverterOutcome };
  'converter:stop': { args: []; result: ConverterOutcome };
  'converter:status': { args: []; result: ConverterOutcome };
  'toggle-devtools': { args: []; result: { opened: boolean } };
  'app:get-version': { args: []; result: string };
  'update:pick-source': { args: []; result: UpdateOutcome };
  'update:auto-detect': { args: []; result: UpdateOutcome };
  'update:check': { args: [chosenPath?: string]; result: unknown };
  'update:download': { args: []; result: UpdateOutcome };
  'update:apply': { args: [opts?: unknown]; result: UpdateOutcome };
}

/** Каналы-уведомления из main в окно (`webContents.send` ↔ `ipcRenderer.on`). */
export interface IpcEvents {
  'diagnostic:event': DiagnosticEntry;
  'update:progress': unknown;
  'update:converter-progress': { done: number; total: number };
  'update:error': unknown;
}

export type InvokeChannel = keyof IpcInvoke;
export type EventChannel = keyof IpcEvents;
