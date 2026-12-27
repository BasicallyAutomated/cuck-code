/**
 * Where tests-first records live (A5.10). The policy's service needs only `get` and `put` (`TestsFirstStore`); the
 * server's store (`dbTestsFirstStore`, ./migrations, both dialects) also keeps what the routes and the ports need
 * beside the record: the base commit the mode started from, the last check's refusal, and removal (the switch off).
 */
import type { Kysely, Selectable } from 'kysely';
import type { TestsFirstRecord } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';

/** One record per session. */
export interface TestsFirstStore {
  get(sessionId: string): Promise<TestsFirstRecord | null>;
  put(record: TestsFirstRecord): Promise<void>;
}

export const memoryTestsFirstStore = (): TestsFirstStore => {
  const rows = new Map<string, TestsFirstRecord>();
  return {
    get: (sessionId) => Promise.resolve(rows.get(sessionId) ?? null),
    put: (record) => Promise.resolve(void rows.set(record.sessionId, record)),
  };
};

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type TestsFirstTables = {
  code_session_tests_first: {
    session_id: string;
    owner_user_id: string;
    record: unknown;
    base_commit: string | null;
    refusal: string | null;
    updated_at: Date;
  };
};

type Row = Selectable<TestsFirstTables['code_session_tests_first']>;

export interface TestsFirstRow {
  readonly record: TestsFirstRecord;
  readonly baseCommit: string | null;
  readonly refusal: string | null;
}

/** The server's store: also the base commit, the last refusal, and the switch off. */
export interface TestsFirstRows extends TestsFirstStore {
  row(sessionId: string): Promise<TestsFirstRow | null>;
  /** Starts the mode: the record and its base, unless a row exists already (the existing one stands). */
  insert(record: TestsFirstRecord, baseCommit: string | null): Promise<void>;
  setRefusal(sessionId: string, refusal: string | null): Promise<void>;
  remove(sessionId: string): Promise<void>;
}

const tablesOf = (db: Kysely<CoreTables>) => db.$extendTables<TestsFirstTables>();

const parsed = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

function recordOf(row: Row): TestsFirstRecord {
  // The owner is the column, never what the JSON says: the answer route's check reads one place.
  return { ...(parsed(row.record) as TestsFirstRecord), ownerUserId: row.owner_user_id };
}

const rowValues = (record: TestsFirstRecord, baseCommit: string | null) => ({
  session_id: record.sessionId,
  owner_user_id: record.ownerUserId,
  record: JSON.stringify(record),
  base_commit: baseCommit,
  refusal: null,
  updated_at: new Date(record.updatedAt),
});

/** The store over the app's database, each call in its own transaction as `scope` (the caller). */
export function dbTestsFirstStore(
  services: AppServices,
  scope: { readonly userId: string; readonly orgId: string | null },
): TestsFirstRows {
  const run = <T>(fn: (db: ReturnType<typeof tablesOf>) => Promise<T>): Promise<T> =>
    withTenant(services.db, scope, (trx) => fn(tablesOf(trx)));
  const read = (sessionId: string): Promise<Row | undefined> =>
    run((db) =>
      db.selectFrom('code_session_tests_first').selectAll().where('session_id', '=', sessionId).executeTakeFirst(),
    );
  return {
    async get(sessionId) {
      const row = await read(sessionId);
      return row === undefined ? null : recordOf(row);
    },
    async row(sessionId) {
      const row = await read(sessionId);
      return row === undefined ? null : { record: recordOf(row), baseCommit: row.base_commit, refusal: row.refusal };
    },
    // An upsert: the service's own `start` puts a new record (no base: changes are then measured against HEAD).
    put: (record) =>
      run(async (db) => {
        await db
          .insertInto('code_session_tests_first')
          .values(rowValues(record, null))
          .onConflict((conflict) =>
            conflict
              .column('session_id')
              .doUpdateSet({ record: JSON.stringify(record), updated_at: new Date(record.updatedAt) }),
          )
          .execute();
      }),
    insert: (record, baseCommit) =>
      run(async (db) => {
        await db
          .insertInto('code_session_tests_first')
          .values(rowValues(record, baseCommit))
          .onConflict((conflict) => conflict.column('session_id').doNothing())
          .execute();
      }),
    setRefusal: (sessionId, refusal) =>
      run(async (db) => {
        await db.updateTable('code_session_tests_first').set({ refusal }).where('session_id', '=', sessionId).execute();
      }),
    remove: (sessionId) =>
      run(async (db) => {
        await db.deleteFrom('code_session_tests_first').where('session_id', '=', sessionId).execute();
      }),
  };
}
