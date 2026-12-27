/**
 * The storage port (A1.2): the one way to open the app folder's database, `node:sqlite` in WAL with
 * `synchronous=NORMAL`, never on NFS (./sqlite.ts, docs/w0/A0.5). The old hosted database dialect of the archived hosted build
 * is gone (L.13; `archive/server-mode`).
 *
 * `transaction` is a plain (eager) transaction and `withTenant` a lazy one (./tenancy.ts, L.12): there is one person, and
 * the local guard (server/features/auth/local.ts) is the only gate. The process model of the CLI and the desktop
 * app: docs/architecture/local-mode.md.
 */
import type { Transaction } from 'kysely';
import type { CoreTables, Db } from './database.ts';
import { trackIo, type GuardReport } from './connection-guard.ts';
import { migrate, pendingMigrations, type MigrationReport, type MigrationSource } from './migrate.ts';
import { openSqlite, type ScopeOptions } from './sqlite.ts';
import { transaction, withTenant, type TenantScope } from './tenancy.ts';

export interface DbHandle {
  readonly db: Db;
  /** `fn` in a plain transaction (./tenancy.ts); commits when it resolves. */
  transaction<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>): Promise<R>;
  /** The old tenant scope (L.12, `scope` ignored): a lazy transaction (./tenancy.ts). */
  withTenant<R>(scope: TenantScope, fn: (trx: Transaction<CoreTables>) => Promise<R>): Promise<R>;
  /** Applies every pending migration of `sources`. */
  migrate(sources: readonly MigrationSource[], log?: (message: string) => void): Promise<MigrationReport>;
  /** The migrations not applied yet (readiness). */
  pendingMigrations(sources: readonly MigrationSource[]): Promise<string[]>;
  /** A request's lazy transaction (./sqlite.ts `requestScope`): reads on the readers until its first write. */
  scope<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>, options?: ScopeOptions): Promise<R>;
  /** One reader's consistent snapshot (./sqlite.ts `readSnapshot`). */
  read<R>(fn: (trx: Transaction<CoreTables>) => Promise<R>): Promise<R>;
  /** A consistent online copy of the database at `file` (./sqlite.ts `backup`: never a plain file copy). */
  backup(file: string): Promise<number>;
  /** Where the guard reports a refused query or a long hold (./connection-guard.ts): the app's logger. */
  reportGuard(report: GuardReport): void;
  /** Strict mode (STRICT_DB_HOLDS): a write transaction or snapshot held past 2 s is rolled back and fails. */
  strictHolds(strict: boolean): void;
  /** Reports every write transaction held across a turn of the event loop (the hang hunter's watch). */
  watchIo(on: boolean): void;
  /** Throws when the database does not answer (readiness). */
  ping(): Promise<void>;
  close(): Promise<void>;
}

export interface CreateDbOptions {
  /** The database file's path, or `:memory:`. */
  readonly url: string;
}

export function createDb(options: CreateDbOptions): DbHandle {
  const sqlite = openSqlite(options.url);
  return {
    db: sqlite.db,
    transaction: (fn) => transaction(sqlite.db, fn),
    withTenant: (scope, fn) => withTenant(sqlite.db, scope, fn),
    // async: a refusal (an edited migration) is a rejected promise, never a synchronous throw.
    migrate: (sources, log) => settle(() => migrate(sqlite.connection, sources, log)),
    pendingMigrations: (sources) => settle(() => pendingMigrations(sqlite.connection, sources)),
    scope: (fn, scopeOptions) => sqlite.scope(fn, scopeOptions),
    read: (fn) => sqlite.read(fn),
    backup: (file) => sqlite.backup(file),
    reportGuard: (report) => {
      sqlite.guard.report = report;
    },
    strictHolds: (strict) => {
      sqlite.guard.strict = strict;
    },
    watchIo: (on) => {
      sqlite.guard.watchIo = on;
      trackIo(on);
    },
    ping: () =>
      settle(() => {
        sqlite.connection.raw.prepare('select 1').get();
      }),
    close: () => sqlite.close(),
  };
}

/** A synchronous `node:sqlite` step as a promise: a throw becomes a rejection, never escapes synchronously. */
function settle<T>(step: () => T): Promise<T> {
  try {
    return Promise.resolve(step());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
