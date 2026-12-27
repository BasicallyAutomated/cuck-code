/**
 * Where reproduction-first records live (round two, lane TESTS; A5.45): one per session, the policy's whole record
 * (packages/agent-runtime/src/modes/repro-first.ts) as JSON. `dbReproFirstStore` is the app's (./migrations, both
 * dialects); `memoryReproFirstStore` is a test's.
 */
import type { Kysely } from 'kysely';
import type { ReproRecord } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';

export interface ReproFirstStore {
  get(sessionId: string): Promise<ReproRecord | null>;
  put(record: ReproRecord): Promise<void>;
}

export const memoryReproFirstStore = (): ReproFirstStore => {
  const rows = new Map<string, ReproRecord>();
  return {
    get: (sessionId) => Promise.resolve(rows.get(sessionId) ?? null),
    put: (record) => Promise.resolve(void rows.set(record.sessionId, record)),
  };
};

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ReproFirstTables = {
  code_session_repro_first: {
    session_id: string;
    owner_user_id: string;
    record: unknown;
    updated_at: Date;
  };
};

const tablesOf = (db: Kysely<CoreTables>) => db.$extendTables<ReproFirstTables>();

const parsed = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

/** The store over the app's database, each call in its own transaction as `scope` (the session's person). */
export function dbReproFirstStore(
  services: AppServices,
  scope: { readonly userId: string; readonly orgId: string | null },
): ReproFirstStore {
  const run = <T>(fn: (db: ReturnType<typeof tablesOf>) => Promise<T>): Promise<T> =>
    withTenant(services.db, scope, (trx) => fn(tablesOf(trx)));
  return {
    get: (sessionId) =>
      run(async (db) => {
        const row = await db
          .selectFrom('code_session_repro_first')
          .selectAll()
          .where('session_id', '=', sessionId)
          .executeTakeFirst();
        // The owner is the column, never what the JSON says.
        return row === undefined ? null : { ...(parsed(row.record) as ReproRecord), ownerUserId: row.owner_user_id };
      }),
    put: (record) =>
      run(async (db) => {
        await db
          .insertInto('code_session_repro_first')
          .values({
            session_id: record.sessionId,
            owner_user_id: record.ownerUserId,
            record: JSON.stringify(record),
            updated_at: new Date(record.updatedAt),
          })
          .onConflict((conflict) =>
            conflict
              .column('session_id')
              .doUpdateSet({ record: JSON.stringify(record), updated_at: new Date(record.updatedAt) }),
          )
          .execute();
      }),
  };
}
