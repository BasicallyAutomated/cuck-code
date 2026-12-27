/** The lineage table (A5.13; ./migrations): what a fork or a replay session was made from. System scope (see there). */
import type { Kysely, Selectable } from 'kysely';
import type { CodeLineageEntry } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { SessionTables } from '../sessions/store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ForkTables = {
  code_session_lineage: {
    session_id: string;
    source_session_id: string;
    kind: 'fork' | 'replay';
    from_turn_id: string | null;
    from_step_index: number | null;
    model_id: string | null;
    matched: string | null;
    created_at: Date;
  };
};

type Row = Selectable<ForkTables['code_session_lineage']> & { readonly title: string | null };
export const forksDb = (db: Kysely<CoreTables>) => db.$extendTables<ForkTables & SessionTables>();

const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

const entryOf = (row: Row): CodeLineageEntry => ({
  sessionId: row.session_id,
  sourceSessionId: row.source_session_id,
  kind: row.kind,
  title: row.title ?? '',
  fromTurnId: row.from_turn_id,
  fromStepIndex: row.from_step_index,
  modelId: row.model_id,
  matched: row.matched === null ? null : (json(row.matched) as CodeLineageEntry['matched']),
  createdAt: row.created_at.toISOString(),
});

export async function recordLineage(
  db: Kysely<CoreTables>,
  entry: Omit<CodeLineageEntry, 'title' | 'createdAt'>,
  at: Date,
): Promise<void> {
  await forksDb(db)
    .insertInto('code_session_lineage')
    .values({
      session_id: entry.sessionId,
      source_session_id: entry.sourceSessionId,
      kind: entry.kind,
      from_turn_id: entry.fromTurnId,
      from_step_index: entry.fromStepIndex,
      model_id: entry.modelId,
      matched: entry.matched === null ? null : JSON.stringify(entry.matched),
      created_at: at,
    })
    .execute();
}

/**
 * The session's parent entry and its children, oldest first, read for `userId` only: the made sessions must still be
 * theirs (a fork handed to a colleague since is no longer listed to the one who made it).
 */
export async function lineageOf(db: Kysely<CoreTables>, sessionId: string, userId: string) {
  const rows = await forksDb(db)
    .selectFrom('code_session_lineage as l')
    .innerJoin('agent_sessions as s', 's.id', 'l.session_id')
    .selectAll('l')
    .select('s.title as title')
    .where('s.user_id', '=', userId)
    .where((eb) => eb.or([eb('l.session_id', '=', sessionId), eb('l.source_session_id', '=', sessionId)]))
    .orderBy('l.created_at')
    .execute();
  const parent = rows.find((row) => row.session_id === sessionId);
  return {
    parent: parent === undefined ? null : entryOf(parent),
    children: rows.filter((row) => row.source_session_id === sessionId).map(entryOf),
  };
}
