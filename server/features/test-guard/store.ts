/**
 * Where test protection's per-session record lives (round two, lane TESTS; A5.45): one row per session, the state as
 * JSON. `dbTestGuardStore` is the app's (./migrations, both dialects); `memoryTestGuardStore` is a test's, and the
 * fallback of a build without this module.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';

export interface TestGuardState {
  /** The commit of the tree when the current turn started (null: none could be taken). */
  readonly baseCommit: string | null;
  /** The turn the base was taken for ended cleanly: the next turn's first tool call takes a new one. */
  readonly stale: boolean;
  /** The test files this session created (root-relative). */
  readonly own: readonly string[];
  /** The tests declared to follow a change the person asked for (`declare_test_update`), oldest first. */
  readonly follows?: readonly FollowedTest[];
}

/** One test declared to follow the person's asked-for change: the file, their words, and old → new. */
export interface FollowedTest {
  readonly path: string;
  readonly request: string;
  readonly was: string;
  readonly now: string;
  /** When it was declared (ISO). */
  readonly at: string;
}

export interface TestGuardStore {
  get(sessionId: string): Promise<TestGuardState | null>;
  put(sessionId: string, ownerUserId: string, state: TestGuardState, now: Date): Promise<void>;
}

export const memoryTestGuardStore = (): TestGuardStore => {
  const rows = new Map<string, TestGuardState>();
  return {
    get: (sessionId) => Promise.resolve(rows.get(sessionId) ?? null),
    put: (sessionId, _owner, state) => Promise.resolve(void rows.set(sessionId, state)),
  };
};

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type TestGuardTables = {
  code_session_test_guard: {
    session_id: string;
    owner_user_id: string;
    state: unknown;
    updated_at: Date;
  };
};

const tablesOf = (db: Kysely<CoreTables>) => db.$extendTables<TestGuardTables>();

function stateOf(value: unknown): TestGuardState {
  const raw: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  const record = (typeof raw === 'object' && raw !== null ? raw : {}) as Readonly<Record<string, unknown>>;
  const own = Array.isArray(record['own'])
    ? record['own'].filter((entry): entry is string => typeof entry === 'string')
    : [];
  const base = record['baseCommit'];
  const follows = Array.isArray(record['follows']) ? record['follows'].filter(isFollowedTest) : [];
  return {
    baseCommit: typeof base === 'string' ? base : null,
    stale: record['stale'] === true,
    own,
    ...(follows.length === 0 ? {} : { follows }),
  };
}

function isFollowedTest(value: unknown): value is FollowedTest {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Readonly<Record<string, unknown>>;
  return ['path', 'request', 'was', 'now', 'at'].every((key) => typeof entry[key] === 'string');
}

/** The store over the app's database, each call in its own transaction as `scope` (the session's person). */
export function dbTestGuardStore(
  services: AppServices,
  scope: { readonly userId: string; readonly orgId: string | null },
): TestGuardStore {
  const run = <T>(fn: (db: ReturnType<typeof tablesOf>) => Promise<T>): Promise<T> =>
    withTenant(services.db, scope, (trx) => fn(tablesOf(trx)));
  return {
    get: (sessionId) =>
      run(async (db) => {
        const row = await db
          .selectFrom('code_session_test_guard')
          .select('state')
          .where('session_id', '=', sessionId)
          .executeTakeFirst();
        return row === undefined ? null : stateOf(row.state);
      }),
    put: (sessionId, ownerUserId, state, now) =>
      run(async (db) => {
        const json = JSON.stringify(state);
        await db
          .insertInto('code_session_test_guard')
          .values({ session_id: sessionId, owner_user_id: ownerUserId, state: json, updated_at: now })
          .onConflict((conflict) => conflict.column('session_id').doUpdateSet({ state: json, updated_at: now }))
          .execute();
      }),
  };
}
