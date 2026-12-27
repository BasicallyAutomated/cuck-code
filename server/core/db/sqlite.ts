/**
 * The storage (A1.2): Kysely over `node:sqlite`. Measured choices (docs/w0/A0.3-A0.5-storage.md): WAL with
 * `synchronous=NORMAL`, foreign keys on, never on NFS (WAL needs shared memory a network filesystem does not give).
 *
 * Two things make a query written for the old hosted database read the same here:
 *  - Parameters: `node:sqlite` binds numbers, strings, bigints, bytes and null only. A `Date` goes in as its ISO string
 *    (what `now()` also writes, so the two compare as text), a boolean as 0/1, an object or array as JSON text.
 *  - Results are TYPE-FAITHFUL by the column's declared type: a `timestamptz`/`timestamp`/`date` column comes back as
 *    a `Date`, `jsonb`/`json` parsed, `boolean` as a boolean — what `pg` answers. Expressions (`count(*)`) have no
 *    declared type and come back as SQLite gave them.
 *
 * Every connection also gets the two the old hosted database functions the shared migrations call in defaults,
 * `now()` (ISO text, UTC, milliseconds) and `gen_random_uuid()`, plus `char_length()` that their length checks call.
 *
 * ONE WRITER, SEVERAL READERS (2026-11-25: one action used to hang the whole engine). A file database opens one
 * writing connection and a small pool of read-only ones:
 *  - A write, and every query of a write transaction, runs on the writer under its lock (./connection-guard.ts
 *    `WriteLock`, taken at `BEGIN IMMEDIATE` and released at commit or rollback; an autocommit write takes it for its
 *    one statement). One process is one writer; the app folder's lock (../app-folder/lock.ts) keeps it to one process.
 *  - A read outside a transaction (a `select`) runs on a reader. In WAL a reader never waits on the writer, so a long
 *    write never stalls a page that only reads, and a request's reads never queue behind another's write.
 *  - A request (../http/routes.ts `scope`) gets a LAZY transaction: its reads go to the readers until its first write,
 *    which takes the writer and begins the transaction; it commits when the handler ends. A handler's slow work before
 *    its first write therefore holds nothing.
 *  - `read(fn)` pins one reader with a deferred `BEGIN` for a consistent snapshot.
 * The busy timeout is never what waits between two of this process's connections (a synchronous sleep on the event
 * loop while the lock's holder cannot run would be a deadlock of its own): readers have a tiny one (WAL index
 * recovery), the writer's only covers another process. `:memory:` gets no readers (they cannot share it): every query
 * runs on the writer under its lock, as the single connection did. `node:sqlite` is synchronous, so a slow query still
 * blocks the event loop (core/http/hang-hunter.test.ts measures that too).
 */
import { randomUUID } from 'node:crypto';
import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import { backup, DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import {
  CompiledQuery,
  DefaultQueryExecutor,
  Kysely,
  SelectQueryNode,
  SingleConnectionProvider,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  Transaction,
  type ConnectionProvider,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type QueryExecutor,
  type QueryResult,
  type SqliteDatabase,
  type SqliteStatement,
  type TransactionSettings,
} from 'kysely';
import {
  chainHolds,
  chainLabel,
  ConnectionGuard,
  currentHold,
  withHold,
  WriteLock,
  type GuardOptions,
  type Hold,
} from './connection-guard.ts';
import type { CoreTables } from './database.ts';

export class SqliteLocationError extends Error {}

/** `statfs` magic numbers of network filesystems SQLite's WAL is unsafe on. */
const NETWORK_FS = new Map<number, string>([
  [0x6969, 'NFS'],
  [0xff534d42, 'CIFS'],
  [0xfe534d42, 'SMB2'],
  [0x517b, 'SMB'],
  [0x65735546, 'FUSE'],
]);

/** Refuses a database file on a network filesystem (Linux; other systems report types the map does not hold). */
export function assertLocalFilesystem(file: string): void {
  if (file === ':memory:') return;
  let type: number;
  try {
    type = statfsSync(dirname(file)).type;
  } catch (error) {
    throw new SqliteLocationError(`the database folder is not reachable: ${(error as Error).message}`, {
      cause: error,
    });
  }
  const name = NETWORK_FS.get(type);
  if (name !== undefined) {
    throw new SqliteLocationError(`refusing a SQLite database on ${name}: put local mode's data on a local disk`);
  }
}

// `timestamp with time zone` is `timestamptz` spelled out (the previews migrations use it).
const DATE_TYPES = new Set(['timestamptz', 'timestamp with time zone', 'timestamp', 'date']);
const JSON_TYPES = new Set(['jsonb', 'json']);

/** A value `node:sqlite` can bind, from what Kysely hands over. */
export function bindable(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') return value;
  if (value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

type Reader = (value: unknown) => unknown;

function readerFor(declared: string | null): Reader | null {
  if (declared === null) return null;
  const type = declared.toLowerCase();
  if (DATE_TYPES.has(type)) return (value) => (typeof value === 'string' ? new Date(value) : value);
  if (JSON_TYPES.has(type)) return (value) => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);
  if (type === 'boolean') return (value) => (typeof value === 'number' ? value !== 0 : value);
  return null;
}

/** One prepared statement, adapted to the shape Kysely's SqliteDriver expects. */
class Statement implements SqliteStatement {
  readonly reader: boolean;
  private readonly readers: readonly (readonly [string, Reader])[];
  private readonly statement: StatementSync;

  constructor(statement: StatementSync) {
    this.statement = statement;
    const columns = statement.columns();
    this.reader = columns.length > 0;
    this.readers = columns.flatMap((column) => {
      const read = readerFor(column.type);
      return read === null ? [] : [[column.name, read] as const];
    });
  }

  private row(raw: unknown): unknown {
    if (this.readers.length === 0) return raw;
    const row = raw as Record<string, unknown>;
    for (const [name, read] of this.readers) if (name in row) row[name] = read(row[name]);
    return row;
  }

  all(parameters: readonly unknown[]): unknown[] {
    return this.statement.all(...parameters.map(bindable)).map((row) => this.row(row));
  }

  run(parameters: readonly unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint } {
    return this.statement.run(...parameters.map(bindable));
  }

  *iterate(parameters: readonly unknown[]): IterableIterator<unknown> {
    for (const row of this.statement.iterate(...parameters.map(bindable))) yield this.row(row);
  }
}

/** The connection, as Kysely sees it. `raw` is for the migrator (multi-statement `exec`). */
export class SqliteConnection implements SqliteDatabase {
  readonly raw: DatabaseSync;

  constructor(raw: DatabaseSync) {
    this.raw = raw;
  }

  prepare(sql: string): SqliteStatement {
    return new Statement(this.raw.prepare(sql));
  }

  close(): void {
    if (this.raw.isOpen) this.raw.close();
  }
}

/** Readers opened at most: a pinned snapshot holds one; autocommit reads share the rest (always one unpinned). */
const MAX_READERS = 4;
/** The readers' busy timeout: WAL index recovery only, never a wait on this process's writer. */
const READER_TIMEOUT_MS = 100;
/** The writer's busy timeout: another process only (the CLI's migration before the engine boots). */
const WRITER_TIMEOUT_MS = 5_000;
/** The WAL is truncated to this after a checkpoint (it never grows without bound between idle checkpoints). */
const JOURNAL_SIZE_LIMIT = 64 * 1024 * 1024;
/** How long the writer must have been idle before the WAL is folded back and truncated. */
const IDLE_CHECKPOINT_MS = 30_000;

/** The functions every connection (the writer and each reader) is given. */
function configure(raw: DatabaseSync): void {
  raw.function('now', { deterministic: false }, () => new Date().toISOString());
  raw.function('gen_random_uuid', { deterministic: false }, () => randomUUID());
  // The old hosted database's `char_length` (the shared migrations' length checks): code points, null in, null out.
  raw.function('char_length', { deterministic: true }, (value) =>
    value === null ? null : Array.from(typeof value === 'string' ? value : String(value)).length,
  );
}

const READ_SQL = /^\s*select\b/i;
/** A connection's own temporary tables live on the writer: a read of one goes there too. */
const TEMP_SQL = /\btemp\./i;

/**
 * Whether a query only reads: a Kysely select, or raw SQL starting with `select`, naming no temporary table. Everything
 * else is a write (a `with … insert`, a `pragma`): it goes to the writer.
 */
export function isReadQuery(compiled: CompiledQuery): boolean {
  const select =
    SelectQueryNode.is(compiled.query) || (compiled.query.kind === 'RawNode' && READ_SQL.test(compiled.sql));
  return select && !TEMP_SQL.test(compiled.sql);
}

function run<R>(connection: SqliteConnection, compiled: CompiledQuery): QueryResult<R> {
  const statement = connection.prepare(compiled.sql);
  if (statement.reader) return { rows: statement.all(compiled.parameters) as R[] };
  const { changes, lastInsertRowid } = statement.run(compiled.parameters);
  return { insertId: BigInt(lastInsertRowid), numAffectedRows: BigInt(changes), rows: [] };
}

interface ReaderSlot {
  readonly connection: SqliteConnection;
  pinned: boolean;
}

/** The writer, its lock and the readers of one database file. */
class SqlitePool {
  readonly writer: SqliteConnection;
  readonly guard: ConnectionGuard;
  readonly lock: WriteLock;
  readonly memory: boolean;
  readonly #file: string;
  readonly #readers: ReaderSlot[] = [];
  readonly #pinWaiters: ((slot: ReaderSlot) => void)[] = [];
  #closed = false;
  #lastCheckpoint = Date.now();
  #checkpoint: NodeJS.Timeout | undefined;

  constructor(file: string, options: GuardOptions) {
    this.#file = file;
    this.memory = file === ':memory:';
    this.guard = new ConnectionGuard(options);
    this.lock = new WriteLock(this.guard);
    const raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: WRITER_TIMEOUT_MS });
    if (!this.memory) {
      raw.exec('pragma journal_mode = wal');
      raw.exec(`pragma journal_size_limit = ${String(JOURNAL_SIZE_LIMIT)}`);
    }
    raw.exec('pragma synchronous = normal');
    configure(raw);
    this.writer = new SqliteConnection(raw);
    this.lock.onIdle = () => {
      this.#scheduleCheckpoint();
    };
  }

  /** A reader for one autocommit read (any unpinned one; a new one when every open one is pinned). */
  reader(): SqliteConnection {
    return (this.#readers.find((slot) => !slot.pinned) ?? this.#open()).connection;
  }

  /** A reader of its own for a snapshot; waits (to the acquire timeout) while all but one are pinned. */
  pin(): Promise<ReaderSlot> {
    const pinned = this.#readers.filter((slot) => slot.pinned).length;
    if (pinned < MAX_READERS - 1) {
      const slot = this.#readers.find((each) => !each.pinned) ?? this.#open();
      slot.pinned = true;
      return Promise.resolve(slot);
    }
    return new Promise((resolve, reject) => {
      const waiter = (slot: ReaderSlot) => {
        clearTimeout(timer);
        resolve(slot);
      };
      const timer = setTimeout(() => {
        const at = this.#pinWaiters.indexOf(waiter);
        if (at >= 0) this.#pinWaiters.splice(at, 1);
        reject(new Error(`internal: waited ${String(this.guard.timeoutMs / 1000)} s for a read snapshot`));
      }, this.guard.timeoutMs);
      this.#pinWaiters.push(waiter);
    });
  }

  unpin(slot: ReaderSlot): void {
    const next = this.#pinWaiters.shift();
    if (next !== undefined) next(slot);
    else slot.pinned = false;
  }

  get pinnedReaders(): number {
    return this.#readers.filter((slot) => slot.pinned).length;
  }

  #open(): ReaderSlot {
    const raw = new DatabaseSync(this.#file, { readOnly: true, timeout: READER_TIMEOUT_MS });
    configure(raw);
    const slot: ReaderSlot = { connection: new SqliteConnection(raw), pinned: false };
    this.#readers.push(slot);
    return slot;
  }

  /** Folds the WAL back into the file and truncates it once the writer has been idle a while (no snapshot open). */
  #scheduleCheckpoint(): void {
    if (this.memory || this.#closed || this.#checkpoint !== undefined) return;
    this.#checkpoint = setTimeout(() => {
      this.#checkpoint = undefined;
      if (this.#closed || this.lock.busy || this.pinnedReaders > 0) return;
      if (Date.now() - this.#lastCheckpoint < IDLE_CHECKPOINT_MS) return;
      this.#lastCheckpoint = Date.now();
      try {
        this.writer.raw.exec('pragma wal_checkpoint(truncate)');
      } catch {
        // Best effort: SQLite's own automatic checkpoints keep running.
      }
    }, IDLE_CHECKPOINT_MS);
    this.#checkpoint.unref();
  }

  /** Closes the readers, folds the WAL back with a FULL checkpoint (A0.5: at run end), then closes the writer. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#checkpoint);
    for (const slot of this.#readers) slot.connection.close();
    this.#readers.length = 0;
    const raw = this.writer.raw;
    if (raw.isOpen) {
      // A transaction still open at close (a request cut off by shutdown) is rolled back, never committed.
      if (raw.isTransaction) raw.exec('rollback');
      if (!this.memory) raw.exec('pragma wal_checkpoint(full)');
    }
    this.writer.close();
  }
}

/** Where a transaction begins (a report names it); the hang hunter asks for a deeper stack. */
function beganHere(frames: number): string | undefined {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = frames;
  try {
    return new Error('the write transaction began here').stack;
  } finally {
    Error.stackTraceLimit = limit;
  }
}

/** Whether a chain other than `own` (and its own transaction) holds the writer, from where the query runs now. */
function otherHolds(own: Hold): boolean {
  for (let at = currentHold(); at !== undefined; at = at.parent) if (at.held && at !== own) return true;
  return chainHolds(own.parent);
}

/**
 * One hand-out of the database: routes each query to a reader or the writer. `lazy` (a request's handle): its first
 * write begins its transaction, which then lasts until `commit`/`rollback`.
 */
class PooledConnection implements DatabaseConnection {
  readonly #pool: SqlitePool;
  readonly #hold: Hold;
  readonly #lazy: boolean;
  #tx: { readonly started: number; readonly stack: string | undefined } | null = null;
  #beginning: Promise<void> | null = null;

  constructor(pool: SqlitePool, hold: Hold, lazy: boolean) {
    this.#pool = pool;
    this.#hold = hold;
    this.#lazy = lazy;
  }

  get begun(): boolean {
    return this.#tx !== null;
  }

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const pool = this.#pool;
    if (this.#tx === null && this.#beginning !== null) await this.#beginning;
    if (this.#tx !== null) return run<R>(pool.writer, compiled);
    const read = isReadQuery(compiled);
    if (read && !pool.memory) {
      if (otherHolds(this.#hold)) pool.guard.staleRead(currentHold());
      return run<R>(pool.reader(), compiled);
    }
    if (this.#lazy && !read) {
      await this.begin();
      return run<R>(pool.writer, compiled);
    }
    if (otherHolds(this.#hold)) throw pool.guard.selfWait();
    await pool.lock.lock();
    try {
      return run<R>(pool.writer, compiled);
    } finally {
      pool.lock.unlock();
    }
  }

  async *streamQuery<R>(compiled: CompiledQuery): AsyncIterableIterator<QueryResult<R>> {
    const { rows } = await this.executeQuery<R>(compiled);
    for (const row of rows) yield { rows: [row] };
  }

  /** Takes the writer and begins the transaction (once; a lazy handle's later calls are no-ops). */
  begin(): Promise<void> {
    if (this.#tx !== null) return Promise.resolve();
    // The stack is taken here, synchronously: past the lock's await only the async frames would be left.
    this.#beginning ??= this.#begin(beganHere(this.#pool.guard.watchIo ? 40 : 10)).finally(() => {
      this.#beginning = null;
    });
    return this.#beginning;
  }

  async #begin(stack: string | undefined): Promise<void> {
    const pool = this.#pool;
    if (otherHolds(this.#hold)) throw pool.guard.selfWait();
    await pool.lock.lock();
    try {
      pool.writer.raw.exec('begin immediate');
    } catch (error) {
      pool.lock.unlock();
      throw error;
    }
    const tx = { started: performance.now(), stack };
    this.#tx = tx;
    if (pool.guard.watchIo) {
      const label = chainLabel(this.#hold);
      const hold = this.#hold;
      // Scheduled before the hold is marked held: the check's own Immediate is not the transaction's IO.
      setImmediate(() => {
        if (this.#tx === tx) pool.guard.acrossIo(label, tx.stack, hold.io);
      });
    }
    this.#hold.io = undefined;
    this.#hold.held = true;
  }

  commit(): Promise<void> {
    const tx = this.#tx;
    if (tx === null) return Promise.resolve();
    const refused = this.#pool.guard.held(
      performance.now() - tx.started,
      'long-hold',
      chainLabel(this.#hold),
      tx.stack,
    );
    if (refused !== null) {
      this.#end();
      return Promise.reject(refused);
    }
    try {
      this.#pool.writer.raw.exec('commit');
    } catch (error) {
      this.#end();
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    this.#release();
    return Promise.resolve();
  }

  rollback(): Promise<void> {
    if (this.#tx !== null) this.#end();
    return Promise.resolve();
  }

  /** Rolls back (when SQLite has not already) and lets the writer go. */
  #end(): void {
    try {
      if (this.#pool.writer.raw.isTransaction) this.#pool.writer.raw.exec('rollback');
    } finally {
      this.#release();
    }
  }

  #release(): void {
    this.#tx = null;
    this.#hold.held = false;
    this.#pool.lock.unlock();
  }
}

/** A pinned reader's snapshot: every query on that reader (a write fails: it is read-only). */
class SnapshotConnection implements DatabaseConnection {
  readonly #connection: SqliteConnection;

  constructor(connection: SqliteConnection) {
    this.#connection = connection;
  }

  executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    try {
      return Promise.resolve(run<R>(this.#connection, compiled));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  async *streamQuery<R>(compiled: CompiledQuery): AsyncIterableIterator<QueryResult<R>> {
    const { rows } = await this.executeQuery<R>(compiled);
    for (const row of rows) yield { rows: [row] };
  }
}

function pooled(connection: DatabaseConnection): PooledConnection {
  if (!(connection instanceof PooledConnection)) throw new Error('internal: not a connection of this database');
  return connection;
}

const quoted = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Kysely's driver over the pool: a transaction takes the writer (`BEGIN IMMEDIATE`) and lets it go at its end. */
class PoolDriver implements Driver {
  readonly #pool: SqlitePool;

  constructor(pool: SqlitePool) {
    this.#pool = pool;
  }

  init(): Promise<void> {
    return Promise.resolve();
  }

  acquireConnection(): Promise<DatabaseConnection> {
    return Promise.resolve(
      new PooledConnection(this.#pool, { held: false, parent: undefined, label: undefined }, false),
    );
  }

  beginTransaction(connection: DatabaseConnection, _settings: TransactionSettings): Promise<void> {
    return pooled(connection).begin();
  }

  commitTransaction(connection: DatabaseConnection): Promise<void> {
    return pooled(connection).commit();
  }

  rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    return pooled(connection).rollback();
  }

  async savepoint(connection: DatabaseConnection, name: string): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw(`savepoint ${quoted(name)}`));
  }

  async rollbackToSavepoint(connection: DatabaseConnection, name: string): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw(`rollback to ${quoted(name)}`));
  }

  async releaseSavepoint(connection: DatabaseConnection, name: string): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw(`release ${quoted(name)}`));
  }

  releaseConnection(): Promise<void> {
    return Promise.resolve();
  }

  destroy(): Promise<void> {
    this.#pool.close();
    return Promise.resolve();
  }
}

/** Hands out one routed connection per use, inside a hold of its own under the caller's chain. */
class PooledProvider implements ConnectionProvider {
  readonly #pool: SqlitePool;

  constructor(pool: SqlitePool) {
    this.#pool = pool;
  }

  provideConnection<T>(consumer: (connection: DatabaseConnection) => Promise<T>): Promise<T> {
    return withHold(async (hold) => {
      const connection = new PooledConnection(this.#pool, hold, false);
      try {
        return await consumer(connection);
      } finally {
        if (connection.begun) await connection.rollback();
      }
    });
  }
}

export interface ScopeOptions {
  /** Begin the write transaction at once (a handler whose reads must be inside it: check-then-insert). */
  readonly eager?: boolean;
  /** What the scope is (`POST /v1/…`, a tool's name): named in a report. */
  readonly label?: string;
}

/** What `scope`, `read` and `afterWrites` need from one open database. */
interface Scopes {
  readonly pool: SqlitePool;
  scope<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>, options?: ScopeOptions): Promise<R>;
  read<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>): Promise<R>;
}

/** Each open database's scopes, by its root handle and that handle's executor (what `$extendTables` keeps). */
const SCOPES = new WeakMap<object, Scopes>();
/** Each lazy request handle's connection, by its executor (what `$extendTables` keeps). */
const LAZY = new WeakMap<QueryExecutor, PooledConnection>();

function scopesOf(db: Kysely<unknown>): Scopes | undefined {
  return SCOPES.get(db) ?? SCOPES.get(db.getExecutor());
}

/**
 * One object per open database, from any of its handles (the root, a request's handle): what per-database state of
 * this process is kept by (../http/rate-limit.ts's counters). Undefined for a handle this file did not open.
 */
export function databaseOf(db: Kysely<unknown>): object | undefined {
  return scopesOf(db);
}

/**
 * Runs `fn` with a request's handle (../http/routes.ts): reads on the readers until its first write, which takes the
 * writer and begins a transaction that commits when `fn` resolves and rolls back when it throws. A database this file
 * did not open gets a plain transaction.
 */
export function requestScope<T, R>(
  db: Kysely<T>,
  fn: (trx: Transaction<T>) => Promise<R>,
  options: ScopeOptions = {},
): Promise<R> {
  const scopes = scopesOf(db as Kysely<unknown>);
  if (scopes === undefined) return db.transaction().execute(fn);
  return scopes.scope(fn as unknown as (trx: Transaction<CoreTables>) => Promise<R>, options);
}

/**
 * Runs `fn` on one reader's snapshot (a deferred `BEGIN`): every read sees the same moment, and nothing waits on the
 * writer. Held past TX_WARN_MS it is reported (strict: it fails). `:memory:` (no readers): a plain transaction.
 */
export function readSnapshot<T, R>(db: Kysely<T>, fn: (trx: Transaction<T>) => Promise<R>): Promise<R> {
  const scopes = scopesOf(db as Kysely<unknown>);
  if (scopes === undefined) return db.transaction().execute(fn);
  return scopes.read(fn as unknown as (trx: Transaction<CoreTables>) => Promise<R>);
}

/**
 * Begins the write transaction of a request's lazy handle now (`transaction(ctx.db, fn)` asks this: what follows must
 * be atomic with its reads). Nothing for any other handle.
 */
export function beginIfLazy(db: Kysely<unknown>): Promise<void> {
  const connection = LAZY.get(db.getExecutor());
  return connection === undefined ? Promise.resolve() : connection.begin();
}

/**
 * Resolves once every write transaction in progress now has ended (the realtime hub's barrier: a message is handled
 * after the transaction that posted it). Call it off the posting chain (`detached`).
 */
export async function afterWrites(db: Kysely<unknown>): Promise<void> {
  const scopes = scopesOf(db);
  if (scopes === undefined) return;
  await scopes.pool.lock.lock();
  scopes.pool.lock.unlock();
}

export interface SqliteHandle {
  readonly db: Kysely<CoreTables>;
  /** The writer: for the migrator (multi-statement `exec`), which runs before any request. */
  readonly connection: SqliteConnection;
  /** The guard (./connection-guard.ts): set its `report` to log a refusal or a long hold; `strict` for tests. */
  readonly guard: ConnectionGuard;
  /** A request's lazy transaction (`requestScope`). */
  scope<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>, options?: ScopeOptions): Promise<R>;
  /** A reader's snapshot (`readSnapshot`). */
  read<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>): Promise<R>;
  /**
   * A consistent copy of the database at `file` (`node:sqlite`'s online backup, in steps off the event loop): every
   * committed row, the WAL's included, none of a transaction still open. Never copy the file itself (it loses the
   * `-wal`) or `VACUUM INTO` (synchronous: it blocks the engine for minutes on a big database). The copy's pages.
   */
  backup(file: string): Promise<number>;
  close(): Promise<void>;
}

/** Opens (creating) a SQLite database for local mode. `file` is a path or `:memory:`. */
export function openSqlite(file: string, options: GuardOptions = {}): SqliteHandle {
  assertLocalFilesystem(file);
  const pool = new SqlitePool(file, options);
  const driver = new PoolDriver(pool);
  const dialect: Dialect = {
    createDriver: () => driver,
    createQueryCompiler: () => new SqliteQueryCompiler(),
    createAdapter: () => new SqliteAdapter(),
    createIntrospector: (db) => new SqliteIntrospector(db),
  };
  const executor = new DefaultQueryExecutor(
    new SqliteQueryCompiler(),
    new SqliteAdapter(),
    new PooledProvider(pool),
    [],
  );
  const props = { config: { dialect }, dialect, driver, executor };
  const db = new Kysely<CoreTables>(props);
  const transactionOn = (connection: DatabaseConnection): Transaction<CoreTables> =>
    new Transaction<CoreTables>({
      ...props,
      executor: executor.withConnectionProvider(new SingleConnectionProvider(connection)),
    });

  const scope: Scopes['scope'] = (fn, scopeOptions = {}) =>
    withHold(async (hold) => {
      const connection = new PooledConnection(pool, hold, true);
      const trx = transactionOn(connection);
      LAZY.set(trx.getExecutor(), connection);
      SCOPES.set(trx.getExecutor(), scopes);
      if (scopeOptions.eager === true) await connection.begin();
      let result;
      try {
        result = await fn(trx);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      await connection.commit();
      return result;
    }, scopeOptions.label);

  const read: Scopes['read'] = async (fn) => {
    if (pool.memory) return db.transaction().execute(fn);
    const slot = await pool.pin();
    const started = performance.now();
    const stack = new Error('the read snapshot began here').stack;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      try {
        if (slot.connection.raw.isTransaction) slot.connection.raw.exec('commit');
      } finally {
        pool.unpin(slot);
      }
    };
    try {
      slot.connection.raw.exec('begin');
      const result = await fn(transactionOn(new SnapshotConnection(slot.connection)));
      end();
      const refused = pool.guard.held(performance.now() - started, 'long-read', chainLabel(), stack);
      if (refused !== null) throw refused;
      return result;
    } finally {
      end();
    }
  };

  const scopes: Scopes = { pool, scope, read };
  SCOPES.set(db, scopes);
  SCOPES.set(executor, scopes);
  let closed = false;
  return {
    db,
    connection: pool.writer,
    guard: pool.guard,
    scope,
    read,
    backup: async (target) => {
      if (pool.memory) throw new Error('an in-memory database has no copy to take');
      // From a reader of its own: it sees committed rows only, and the writer is never held for it.
      const slot = await pool.pin();
      try {
        return await backup(slot.connection.raw, target, { rate: 256 });
      } finally {
        pool.unpin(slot);
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      await db.destroy();
    },
  };
}
