/**
 * The LAN page's sign-ins in the app's database (./migrations/0001_lan_sessions.sql): the rows the gateway's session
 * store reads and writes (server/core/lan/sessions.ts has the rules). Only a token's SHA-256 is ever stored.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { LanSessionRow, LanSessionRows } from '../../core/lan/sessions.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type LanTables = {
  lan_sessions: {
    token_hash: string;
    created_at: Date;
    last_used_at: Date;
    expires_at: Date;
    user_id: string | null;
  };
};

export const lanDb = (db: Kysely<CoreTables>): Kysely<CoreTables & LanTables> => db.$extendTables<LanTables>();

export function databaseLanSessionRows(handle: Kysely<CoreTables>): LanSessionRows {
  const db = lanDb(handle);
  const toRow = (row: {
    token_hash: string;
    created_at: Date;
    last_used_at: Date;
    expires_at: Date;
    user_id: string | null;
  }) =>
    ({
      hash: row.token_hash,
      createdAt: row.created_at.getTime(),
      lastUsedAt: row.last_used_at.getTime(),
      expiresAt: row.expires_at.getTime(),
      userId: row.user_id,
    }) satisfies LanSessionRow;
  return {
    async get(hash) {
      const row = await db.selectFrom('lan_sessions').selectAll().where('token_hash', '=', hash).executeTakeFirst();
      return row === undefined ? null : toRow(row);
    },
    async insert(row) {
      await db
        .insertInto('lan_sessions')
        .values({
          token_hash: row.hash,
          created_at: new Date(row.createdAt),
          last_used_at: new Date(row.lastUsedAt),
          expires_at: new Date(row.expiresAt),
          user_id: row.userId ?? null,
        })
        .execute();
    },
    async touch(hash, at) {
      await db
        .updateTable('lan_sessions')
        .set({ last_used_at: new Date(at) })
        .where('token_hash', '=', hash)
        .execute();
    },
    async setUser(hash, userId) {
      await db.updateTable('lan_sessions').set({ user_id: userId }).where('token_hash', '=', hash).execute();
    },
    async delete(hash) {
      await db.deleteFrom('lan_sessions').where('token_hash', '=', hash).execute();
    },
    async deleteAll(keep) {
      const query = db.deleteFrom('lan_sessions');
      const result = await (keep === null ? query : query.where('token_hash', '<>', keep)).executeTakeFirst();
      return Number(result.numDeletedRows);
    },
    async deleteFor(userId, keep) {
      const query = db.deleteFrom('lan_sessions').where('user_id', '=', userId);
      const result = await (keep === null ? query : query.where('token_hash', '<>', keep)).executeTakeFirst();
      return Number(result.numDeletedRows);
    },
    async deleteExpired(now) {
      const result = await db.deleteFrom('lan_sessions').where('expires_at', '<=', new Date(now)).executeTakeFirst();
      return Number(result.numDeletedRows);
    },
    async trim(max) {
      const newest = db.selectFrom('lan_sessions').select('token_hash').orderBy('created_at', 'desc').limit(max);
      await db.deleteFrom('lan_sessions').where('token_hash', 'not in', newest).execute();
    },
  };
}
