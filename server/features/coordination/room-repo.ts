/**
 * The room's the old hosted database store (A2.41; ./migrations/0001_coordination_room.sql): a `RoomStore` over a Kysely handle, the
 * request's (or the session's) tenant transaction, so row-level security decides what it sees. A claim's check and
 * insert run under a transaction-scoped advisory lock on the claimed name, so two servers never grant one machine
 * twice.
 */
import { type ColumnType, type Kysely, type Selectable } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { HoldingScope, RoomStore } from './room-store.ts';
import type { NewPost, RoomLeadRecord, RoomPostKind, RoomResourceKind, RoomScope, StoredPost } from './room-types.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type CoordinationTables = {
  coordination_room_posts: {
    id: string;
    seq: ColumnType<string, never, never>;
    room_key: string;
    scope: RoomScope;
    org_id: string | null;
    project_id: string | null;
    kind: RoomPostKind;
    author_kind: 'person' | 'agent' | 'system';
    author_name: string;
    author_person_id: string | null;
    author_session_id: string | null;
    text: string;
    resource_kind: RoomResourceKind | null;
    resource_name: string | null;
    expires_at: Date | null;
    for_agent: string | null;
    holder_session_id: string | null;
    holder_person_id: string | null;
    releases: string | null;
    released_at: Date | null;
    at: Date;
  };
  coordination_room_leads: {
    room_key: string;
    org_id: string | null;
    project_id: string | null;
    lead_session_id: string;
    lead_name: string;
    set_by: string | null;
    updated_at: Date;
  };
};

export type CoordinationDb = Kysely<CoreTables & CoordinationTables>;
export const coordinationDb = (db: Kysely<CoreTables>): CoordinationDb => db.$extendTables<CoordinationTables>();

type PostRow = Selectable<CoordinationTables['coordination_room_posts']>;

const ms = (date: Date | null): number | null => (date === null ? null : date.getTime());

function fromRow(row: PostRow): StoredPost {
  return {
    id: row.id,
    seq: Number(row.seq),
    roomKey: row.room_key,
    scope: row.scope,
    orgId: row.org_id,
    projectId: row.project_id,
    kind: row.kind,
    authorKind: row.author_kind,
    authorName: row.author_name,
    authorPersonId: row.author_person_id,
    authorSessionId: row.author_session_id,
    text: row.text,
    resource:
      row.resource_kind === null || row.resource_name === null
        ? null
        : { kind: row.resource_kind, name: row.resource_name },
    expiresAt: ms(row.expires_at),
    forAgent: row.for_agent,
    holderSessionId: row.holder_session_id,
    holderPersonId: row.holder_person_id,
    releases: row.releases,
    releasedAt: ms(row.released_at),
    at: row.at.getTime(),
  };
}

/** A the old hosted database-backed store over `db` (a transaction: the advisory lock lasts until it ends). */
export function pgRoomStore(db: Kysely<CoreTables>): RoomStore {
  const cdb = coordinationDb(db);
  const posts = () => cdb.selectFrom('coordination_room_posts').selectAll();
  return {
    async insert(post: NewPost) {
      const row = await cdb
        .insertInto('coordination_room_posts')
        .values({
          id: post.id,
          room_key: post.roomKey,
          scope: post.scope,
          org_id: post.orgId,
          project_id: post.projectId,
          kind: post.kind,
          author_kind: post.authorKind,
          author_name: post.authorName,
          author_person_id: post.authorPersonId,
          author_session_id: post.authorSessionId,
          text: post.text,
          resource_kind: post.resource?.kind ?? null,
          resource_name: post.resource?.name ?? null,
          expires_at: post.expiresAt === null ? null : new Date(post.expiresAt),
          for_agent: post.forAgent,
          holder_session_id: post.holderSessionId,
          holder_person_id: post.holderPersonId,
          releases: post.releases,
          released_at: post.releasedAt === null ? null : new Date(post.releasedAt),
          at: new Date(post.at),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return fromRow(row);
    },
    async get(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
      const row = await posts().where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : fromRow(row);
    },
    async list(roomKey, options) {
      let query = posts().where('room_key', '=', roomKey);
      if (options.beforeSeq !== undefined) query = query.where('seq', '<', String(options.beforeSeq));
      if (options.afterSeq !== undefined) {
        const rows = await query
          .where('seq', '>', String(options.afterSeq))
          .orderBy('seq', 'asc')
          .limit(options.limit)
          .execute();
        return rows.map(fromRow);
      }
      const rows = await query.orderBy('seq', 'desc').limit(options.limit).execute();
      return rows.reverse().map(fromRow);
    },
    async holding(scope: HoldingScope, kind, now) {
      let query = posts()
        .where('kind', 'in', ['claim', 'allocation'])
        .where('released_at', 'is', null)
        .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', new Date(now))]));
      if (kind !== null) query = query.where('resource_kind', '=', kind);
      if (scope.roomKey !== undefined) query = query.where('room_key', '=', scope.roomKey);
      if (scope.orgId !== undefined) query = query.where('org_id', '=', scope.orgId);
      return (await query.orderBy('seq', 'asc').execute()).map(fromRow);
    },
    async markReleased(id, at) {
      const result = await cdb
        .updateTable('coordination_room_posts')
        .set({ released_at: new Date(at) })
        .where('id', '=', id)
        .where('released_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) === 1;
    },
    async extend(id, expiresAt) {
      await cdb
        .updateTable('coordination_room_posts')
        .set({ expires_at: new Date(expiresAt) })
        .where('id', '=', id)
        .execute();
    },
    withLock(_key, run) {
      // SQLite has one connection that serialises every write: the transaction is the lock already.
      return run();
    },
    async lead(roomKey): Promise<RoomLeadRecord | null> {
      const row = await cdb
        .selectFrom('coordination_room_leads')
        .select(['lead_session_id', 'lead_name'])
        .where('room_key', '=', roomKey)
        .executeTakeFirst();
      return row === undefined ? null : { sessionId: row.lead_session_id, name: row.lead_name };
    },
    async setLead(roomKey, orgId, lead, by) {
      if (lead === null) {
        await cdb.deleteFrom('coordination_room_leads').where('room_key', '=', roomKey).execute();
        return;
      }
      const projectId = roomKey.startsWith('project:') ? roomKey.slice('project:'.length) : null;
      await cdb
        .insertInto('coordination_room_leads')
        .values({
          room_key: roomKey,
          org_id: orgId,
          project_id: projectId,
          lead_session_id: lead.sessionId,
          lead_name: lead.name,
          set_by: by,
          updated_at: new Date(),
        })
        .onConflict((oc) =>
          oc.column('room_key').doUpdateSet({
            lead_session_id: lead.sessionId,
            lead_name: lead.name,
            set_by: by,
            updated_at: new Date(),
          }),
        )
        .execute();
    },
  };
}
