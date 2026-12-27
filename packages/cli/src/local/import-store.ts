/**
 * The legacy import's records in local mode (A2d.1): the SQLite form of the imports tables beside `LocalStore`'s own,
 * in the same `local.db`. It lives apart from ./store.ts because its row type and schema come from the reference
 * server's imports feature (server/features/imports/local.ts), so `pnpm strip:server` removes this file and the
 * `import` command with the server while the rest of local mode stays.
 */
import { LOCAL_IMPORTS_SQLITE } from '../../../../server/features/imports/local-schema.ts';
import type { LocalImportRow, LocalImportStore } from '../../../../server/features/imports/local.ts';
import type { LocalStore } from './store.ts';

/** `store`'s projects plus the `local_imports` table (created on first use). */
export function localImportStore(store: LocalStore, now: () => number = Date.now): LocalImportStore {
  store.db.exec(LOCAL_IMPORTS_SQLITE);
  const save = store.db.prepare(
    'insert into local_imports (id, project_id, name, source_label, phase, files_done, files_total, bytes_done, ' +
      'bytes_total, ignored, history, history_note, inventory, secrets, error_code, error_message, created_at, ' +
      'updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'on conflict (id) do update set phase = excluded.phase, files_done = excluded.files_done, ' +
      'files_total = excluded.files_total, bytes_done = excluded.bytes_done, bytes_total = excluded.bytes_total, ' +
      'ignored = excluded.ignored, history = excluded.history, history_note = excluded.history_note, ' +
      'inventory = excluded.inventory, secrets = excluded.secrets, error_code = excluded.error_code, ' +
      'error_message = excluded.error_message, updated_at = excluded.updated_at',
  );
  return {
    createProject: (name) => store.createProject(name),
    dropProject: (id) => {
      store.dropProject(id);
    },
    /** Writes an import's row, replacing it by id (every step of the job saves the whole row). */
    saveImport(row: LocalImportRow): void {
      const at = now();
      save.run(
        row.id,
        row.projectId,
        row.name,
        row.sourceLabel,
        row.phase,
        row.filesDone,
        row.filesTotal,
        row.bytesDone,
        row.bytesTotal,
        row.ignored,
        row.history,
        row.historyNote,
        row.inventory === null ? null : JSON.stringify(row.inventory),
        row.secrets === null ? null : JSON.stringify(row.secrets),
        row.errorCode,
        row.errorMessage,
        at,
        at,
      );
    },
  };
}
