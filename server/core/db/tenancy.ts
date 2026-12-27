/**
 * The request's transaction (L.12, the core untangle). There is one person and their one hidden organisation
 * (core/auth/principal.ts › LOCAL_USER_ID, LOCAL_ORG_ID), so there is nothing to scope: `transaction` is a plain
 * transaction, committed when `fn` resolves and rolled back when it throws. The archived hosted build's row-level
 * security (`archive/server-mode`) and its the old hosted database dialect are gone (L.13).
 *
 * `withTenant(db, scope, fn)` is the old name, kept as a thin alias so the call sites that still build a scope compile
 * unchanged; the scope is read by nothing. Called on an open transaction (a handler's `ctx.db`), both reuse it instead
 * of opening a second one: Kysely refuses a transaction inside a transaction, and SQLite's one connection would wait
 * for itself.
 */
import type { Kysely, Transaction } from 'kysely';
import type { Db } from './database.ts';
import { beginIfLazy, requestScope } from './sqlite.ts';

/** What call sites still pass to `withTenant`. Read by nothing (L.12): kept so they compile unchanged. */
export interface TenantScope {
  readonly userId: string;
  readonly orgId: string | null;
}

/** The transaction's one replaceable step (a proof swaps it for a mutant; production never does). */
export interface TenancySeams {
  /** Runs first in every new transaction: nothing (the real one). The proof's mutant sets an org scope here. */
  enter(trx: Transaction<unknown>): Promise<void>;
}
const realSeams = (): TenancySeams => ({ enter: () => Promise.resolve() });
export const tenancySeams: TenancySeams = realSeams();
export function resetTenancySeams(): void {
  Object.assign(tenancySeams, realSeams());
}

/**
 * Runs `fn` in a transaction (a new one, or `db` itself when it is one already); commits when `fn` resolves. On a
 * request's lazy handle (../http/routes.ts) it begins that handle's write transaction now: what `fn` reads is then
 * read inside it, so a check and the write it decides are atomic.
 */
export async function transaction<T, R>(db: Db<T>, fn: (trx: Transaction<T>) => Promise<R>): Promise<R> {
  if (db.isTransaction) {
    await beginIfLazy(db as unknown as Kysely<unknown>);
    return fn(db as Transaction<T>);
  }
  return db.transaction().execute(async (trx) => {
    await tenancySeams.enter(trx as unknown as Transaction<unknown>);
    return fn(trx);
  });
}

/**
 * The old tenant scope (L.12): `scope` is ignored. It was the hosted build's row-level security around a piece of
 * work, never a request for atomicity, and most of its call sites wrap READS (often with file IO between them). So it
 * is a LAZY transaction (./sqlite.ts `requestScope`): reads on the read connections, the writer taken at the first
 * write, committed when `fn` resolves. On an open transaction (a handler's `ctx.db`) it reuses it as it is. Work
 * whose reads must be atomic with its writes asks for `transaction(db, fn)`.
 */
export function withTenant<T, R>(db: Db<T>, _scope: TenantScope, fn: (trx: Transaction<T>) => Promise<R>): Promise<R> {
  if (db.isTransaction) return fn(db as Transaction<T>);
  return requestScope(db, async (trx) => {
    await tenancySeams.enter(trx as unknown as Transaction<unknown>);
    return fn(trx);
  });
}
