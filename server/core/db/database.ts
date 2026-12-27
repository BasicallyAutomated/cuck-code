/**
 * The database handle: Kysely over the app folder's SQLite file (./sqlite.ts, opened through ./port.ts). Every module types its own tables (`<Module>Tables` in its
 * repo.ts) and widens the handle with `db.$extendTables<…>()`, so no file lists every table of the app and removing a
 * module removes its types with it.
 *
 * Two ways in:
 *  - `transaction(db, fn)` (its old name `withTenant(db, scope, fn)`, ./tenancy.ts): a plain transaction. Every
 *    signed-in route runs inside one.
 *  - the bare handle: each query on its own (the job worker, local mode's system-handle routes).
 * There is one person (core/auth/principal.ts), so neither selects whose rows are visible (L.12).
 */
import type { Generated, Kysely } from 'kysely';

/** Tables of the core infrastructure (core/db/migrations). */
export interface CoreTables {
  schema_migrations: {
    module: string;
    name: string;
    checksum: string;
    applied_at: Generated<Date>;
  };
  jobs: {
    id: Generated<string>;
    type: string;
    payload: unknown;
    status: Generated<'pending' | 'running' | 'done' | 'failed'>;
    run_at: Generated<Date>;
    attempts: Generated<number>;
    max_attempts: Generated<number>;
    dedupe_key: string | null;
    trace_parent: string | null;
    locked_at: Date | null;
    locked_by: string | null;
    last_error: string | null;
    created_at: Generated<Date>;
    finished_at: Date | null;
  };
  idempotency_keys: {
    scope: string;
    key: string;
    request_hash: string;
    status_code: number | null;
    response_body: string | null;
    response_type: string | null;
    created_at: Generated<Date>;
  };
  rate_limit_counters: {
    bucket: string;
    key_hash: string;
    window_start: Date;
    count: number;
  };
}

export type Db<T = CoreTables> = Kysely<T>;
