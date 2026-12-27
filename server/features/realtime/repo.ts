/** The realtime module's tables (./migrations) and the queries the hub and the publisher share. */
import { sql, type Generated, type Kysely } from 'kysely';
import type { RealtimeEvent } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { IdentityTables } from '../../core/db/identity.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type RealtimeTables = {
  realtime_events: {
    /** Insert order (not the cursor). The old hosted database only: on SQLite the seq is given at insert (migrations/0003). */
    id: Generated<string>;
    /**
     * The resume cursor, in commit order: on the old hosted database null until realtime_assign_seqs numbers it (migrations/0002);
     * on SQLite given at insert (one connection serialises the transactions, so insert order is commit order).
     */
    seq: Generated<string | null>;
    org_id: string | null;
    user_ids: string[] | null;
    except_user: string | null;
    event: RealtimeEvent | string;
    created_at: Date;
  };
  realtime_state: {
    id: Generated<boolean>;
    pruned_through: string;
  };
  realtime_connections: {
    id: string;
    user_id: string;
    org_id: string | null;
    instance_id: string;
    connected_at: Generated<Date>;
    seen_at: Generated<Date>;
  };
  realtime_viewers: {
    connection_id: string;
    resource: string;
    org_id: string | null;
    user_id: string;
  };
};

export type RealtimeDb = Kysely<CoreTables & IdentityTables & RealtimeTables>;

export const realtimeDb = (db: Kysely<CoreTables>): RealtimeDb => db.$extendTables<IdentityTables & RealtimeTables>();

/** A stored event as the hub reads it. */
export interface StoredEvent {
  readonly seq: bigint;
  readonly orgId: string | null;
  readonly userIds: readonly string[] | null;
  readonly except: string | null;
  readonly event: RealtimeEvent;
}

interface EventRow {
  seq: string;
  org_id: string | null;
  user_ids: string[] | null;
  except_user: string | null;
  event: RealtimeEvent;
}

const stored = (row: EventRow): StoredEvent => ({
  seq: BigInt(row.seq),
  orgId: row.org_id,
  userIds: row.user_ids,
  except: row.except_user,
  event: row.event,
});

/** The newest seq (0 before the first event). */
export async function headSeq(db: RealtimeDb): Promise<bigint> {
  const row = await db
    .selectFrom('realtime_events')
    .select(sql<string>`cast(coalesce(max(seq), 0) as text)`.as('head'))
    .executeTakeFirstOrThrow();
  return BigInt(row.head);
}

export async function prunedThrough(db: RealtimeDb): Promise<bigint> {
  const row = await db.selectFrom('realtime_state').select('pruned_through').executeTakeFirstOrThrow();
  return BigInt(row.pruned_through);
}

/** Events after `cursor` (exclusive), ascending: at most `limit`. */
export async function eventsAfter(db: RealtimeDb, cursor: bigint, limit: number): Promise<StoredEvent[]> {
  const rows = await db
    .selectFrom('realtime_events')
    .select(['seq', 'org_id', 'user_ids', 'except_user', 'event'])
    .where('seq', '>', cursor.toString())
    .orderBy('seq')
    .limit(limit)
    .execute();
  return (rows as EventRow[]).map(stored);
}

/** What a user may replay after `cursor`: their events and their organisation's, at most `limit`. */
export async function replayFor(
  db: RealtimeDb,
  user: { readonly userId: string; readonly orgId: string | null },
  cursor: bigint,
  limit: number,
): Promise<StoredEvent[]> {
  const { userId, orgId } = user;
  const rows = await db
    .selectFrom('realtime_events')
    .select(['seq', 'org_id', 'user_ids', 'except_user', 'event'])
    .where('seq', '>', cursor.toString())
    .where((eb) => eb.or([eb('except_user', 'is', null), eb('except_user', '<>', userId)]))
    .where((eb) =>
      eb.or([
        eb.and([
          eb('user_ids', 'is not', null),
          sql<boolean>`exists (select 1 from json_each(user_ids) where value = ${userId})`,
          orgId === null ? eb('org_id', 'is', null) : eb.or([eb('org_id', 'is', null), eb('org_id', '=', orgId)]),
        ]),
        ...(orgId === null ? [] : [eb.and([eb('user_ids', 'is', null), eb('org_id', '=', orgId)])]),
      ]),
    )
    .orderBy('seq')
    .limit(limit)
    .execute();
  return (rows as EventRow[]).map(stored);
}
