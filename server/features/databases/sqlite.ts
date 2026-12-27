/**
 * A linked SQLite file, read on this machine (node:sqlite, as server/core/db/sqlite.ts opens the app's own readers):
 * opened READ-ONLY with `query_only` on, so even a statement the guard (./guard.ts) let through cannot write, in a
 * child process that is killed when it runs past its time (a runaway recursive CTE, a huge cross join: SQLite's own
 * loop never returns to JavaScript, so only a kill stops it), so no read holds the engine. Rows come back as cells: numbers, text, null; a big integer as text, bytes as `\x…` hex.
 */
import { spawn } from 'node:child_process';
import type { DatabaseCell, DatabaseRows, DatabaseTable } from '../../../src/api/contract/index.ts';

export const SQLITE_READ_TIMEOUT_MS = 15_000;
/** A cell's text is cut here (a page of rows stays small). */
export const MAX_CELL_CHARS = 4_000;
/** A proof sets `hideLimits` to run the child as on a Node without `DatabaseSync.limits`. */
export const sqliteTestHooks = { hideLimits: false };

export type SqliteJob =
  | { readonly kind: 'tables' }
  | { readonly kind: 'read'; readonly sql: string; readonly offset: number; readonly limit: number }
  /** An approved row change (./changes.ts): its own read-write open, one transaction, exactly one row or none. */
  | { readonly kind: 'write'; readonly sql: string; readonly params: readonly (string | number | null)[] };

/** The child's code (a plain script: its own process, nothing of the app loaded; the job on stdin, the answer on stdout). */
const CHILD = String.raw`
const { DatabaseSync } = require('node:sqlite');
const workerData = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const parentPort = { postMessage: (answer) => process.stdout.write(JSON.stringify(answer)) };
const MAX = workerData.maxCell;
const cell = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
  if (v instanceof Uint8Array) return '\\x' + Buffer.from(v.subarray(0, MAX / 2)).toString('hex');
  const text = String(v);
  return text.length > MAX ? text.slice(0, MAX) + '…' : text;
};
const q = (name) => '"' + String(name).replace(/"/g, '""') + '"';
let db;
try {
  const job = workerData.job;
  db = new DatabaseSync(workerData.file, { readOnly: job.kind !== 'write', timeout: 2000, allowExtension: false });
  // The value-length limit is a security property: a Node whose DatabaseSync has no limits (older 24.x) must refuse, not run unbounded.
  const limits = workerData.hideLimits ? undefined : db.limits;
  if (!limits) throw new Error("This Node (" + process.version + ") cannot cap the size of a SQLite value, so database reads are refused. Use Node 24.21 or newer.");
  limits.length = workerData.maxLength; limits.sqlLength = 1000000;
  // Sorts and temporary tables in memory, inside the address-space cap, never on the disk (re-review R4).
  db.exec('PRAGMA temp_store = MEMORY');
  if (job.kind !== 'write') db.exec('PRAGMA query_only = ON');
  if (job.kind === 'write') {
    db.exec('BEGIN IMMEDIATE');
    const result = db.prepare(job.sql).run(...job.params);
    if (Number(result.changes) !== 1) {
      db.exec('ROLLBACK');
      parentPort.postMessage({ ok: false, message: 'The change touched ' + String(result.changes) + ' rows, not one: nothing was written.' });
    } else {
      db.exec('COMMIT');
      parentPort.postMessage({ ok: true, changes: 1 });
    }
  } else if (job.kind === 'tables') {
    const tables = db.prepare("SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    parentPort.postMessage({ ok: true, tables: tables.map((t) => ({
      schema: null, name: t.name, kind: t.type === 'view' ? 'view' : 'table',
      columns: db.prepare('PRAGMA table_info(' + q(t.name) + ')').all().map((c) => ({
        name: c.name, type: c.type || '', nullable: c.notnull === 0 && c.pk === 0, primaryKey: c.pk > 0,
      })),
    })) });
  } else {
    const statement = db.prepare(job.sql);
    if (typeof statement.setReturnArrays === 'function') statement.setReturnArrays(true);
    const columns = statement.columns().map((c) => c.name);
    const rows = [];
    let seen = 0;
    let more = false;
    for (const row of statement.iterate()) {
      if (seen++ < job.offset) continue;
      if (rows.length === job.limit) { more = true; break; }
      const values = Array.isArray(row) ? row : columns.map((name) => row[name]);
      rows.push(values.map(cell));
    }
    parentPort.postMessage({ ok: true, columns, rows, more });
  }
} catch (error) {
  parentPort.postMessage({ ok: false, message: error && error.message ? String(error.message) : String(error) });
} finally {
  try { db && db.close(); } catch {}
}
`;

export class SqliteReadError extends Error {
  override readonly name = 'SqliteReadError';
}

interface WorkerAnswer {
  readonly ok: boolean;
  readonly message?: string;
  readonly tables?: readonly DatabaseTable[];
  readonly columns?: readonly string[];
  readonly rows?: readonly (readonly DatabaseCell[])[];
  readonly more?: boolean;
}

/**
 * Memory (review finding 4): one value or blob is at most MAX_VALUE_BYTES (SQLite's length limit: a `printf` of a
 * huge width fails "string or blob too big" instead of allocating it), the child's address space is capped, and at
 * most SQLITE_AT_ONCE children run at once (up to SQLITE_WAITING more wait; past that a read is refused).
 */
export const MAX_VALUE_BYTES = 10_000_000;
const ADDRESS_SPACE_KB = 1_572_864;
export const SQLITE_AT_ONCE = 2;
const SQLITE_WAITING = 16;
/** How many ran together at most (a proof reads and resets it). */
export const sqliteLoad = { running: 0, peak: 0 };
const queue: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (sqliteLoad.running >= SQLITE_AT_ONCE) {
    if (queue.length >= SQLITE_WAITING)
      throw new SqliteReadError('Too many database reads at once: try again shortly.');
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  sqliteLoad.running += 1;
  sqliteLoad.peak = Math.max(sqliteLoad.peak, sqliteLoad.running);
  try {
    return await work();
  } finally {
    sqliteLoad.running -= 1;
    queue.shift()?.();
  }
}

/** Runs one job on `file` in its own process, in turn; killed (and refused) past `timeoutMs`. */
function runJob(file: string, job: SqliteJob, timeoutMs: number): Promise<WorkerAnswer> {
  return inTurn(() => spawnJob(file, job, timeoutMs));
}

function spawnJob(file: string, job: SqliteJob, timeoutMs: number): Promise<WorkerAnswer> {
  return new Promise((resolve, reject) => {
    // No NODE_OPTIONS or anything else of this process's environment: a bare node with a small heap.
    const node = [process.execPath, '--max-old-space-size=256', '--no-warnings', '-e', CHILD];
    // The address space capped too (the V8 heap flag caps only V8's own; SQLite allocates outside it).
    const argv =
      process.platform === 'win32'
        ? node
        : ['/bin/sh', '-c', `ulimit -v ${String(ADDRESS_SPACE_KB)} 2>/dev/null; exec "$0" "$@"`, ...node];
    const child = spawn(argv[0] ?? process.execPath, argv.slice(1), {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { PATH: process.env['PATH'] ?? '' },
    });
    const chunks: Buffer[] = [];
    let settled = false;
    const settle = (act: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill('SIGKILL');
      act();
    };
    const timer = setTimeout(() => {
      settle(() => {
        reject(new SqliteReadError(`The read ran past ${String(timeoutMs / 1000)} s and was stopped.`));
      });
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.once('error', (error) => {
      settle(() => {
        reject(new SqliteReadError(error.message));
      });
    });
    child.once('close', () => {
      settle(() => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as WorkerAnswer);
        } catch {
          reject(new SqliteReadError('The read stopped before it answered.'));
        }
      });
    });
    child.stdin.end(
      JSON.stringify({
        file,
        job,
        maxCell: MAX_CELL_CHARS,
        maxLength: MAX_VALUE_BYTES,
        hideLimits: sqliteTestHooks.hideLimits,
      }),
    );
  });
}

/** The file's tables and views with their columns. */
export async function sqliteTables(
  file: string,
  timeoutMs = SQLITE_READ_TIMEOUT_MS,
): Promise<readonly DatabaseTable[]> {
  const answer = await runJob(file, { kind: 'tables' }, timeoutMs);
  if (!answer.ok) throw new SqliteReadError(answer.message ?? 'The tables could not be read.');
  return answer.tables ?? [];
}

/** One page of a read statement's rows (the statement already passed ./guard.ts). */
export async function sqliteRead(
  file: string,
  sql: string,
  page: { readonly offset: number; readonly limit: number },
  timeoutMs = SQLITE_READ_TIMEOUT_MS,
): Promise<DatabaseRows> {
  const started = performance.now();
  const answer = await runJob(file, { kind: 'read', sql, offset: page.offset, limit: page.limit }, timeoutMs);
  if (!answer.ok) throw new SqliteReadError(answer.message ?? 'The query failed.');
  return {
    columns: answer.columns ?? [],
    rows: answer.rows ?? [],
    offset: page.offset,
    limit: page.limit,
    hasMore: answer.more === true,
    ms: Math.round(performance.now() - started),
  };
}

/** Runs an approved row change (one row exactly, else rolled back). */
export async function sqliteWrite(
  file: string,
  sql: string,
  params: readonly (string | number | null)[],
  timeoutMs = SQLITE_READ_TIMEOUT_MS,
): Promise<void> {
  const answer = await runJob(file, { kind: 'write', sql, params }, timeoutMs);
  if (!answer.ok) throw new SqliteReadError(answer.message ?? 'The change failed.');
}

/** A name quoted for SQL (`"a""b"`). */
export const quoteName = (name: string): string => `"${name.replaceAll('"', '""')}"`;
