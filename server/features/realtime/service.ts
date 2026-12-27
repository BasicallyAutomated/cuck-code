/**
 * Publishing (the `publishRealtime` hook every module calls) and the rules shared by the hub: cursors, audiences,
 * pruning.
 *
 *  - A stored event is a row in `realtime_events`, written in the caller's transaction, its seq given at insert
 *    (already in commit order); this process's hub fetches what follows its last seq and sends it to its matching
 *    connections.
 *  - An ephemeral event (`{ ephemeral: true }`: typing, presence, terminal output) is the channel message itself:
 *    nothing is stored, a reconnecting client does not get it again.
 *  - A cursor is the decimal seq of the last stored event a connection was sent; an ephemeral event carries the
 *    connection's current cursor, so resuming from any frame's cursor is right.
 *
 * The channel is the hub's own process (`registerLocalBus`, one engine process). A message posted inside a
 * transaction reaches the hub only once that transaction has let go of the one connection (every query waits for
 * it), so a stored event is fetched after its commit and a rolled-back one is never seen.
 */
import { sql, type Kysely } from 'kysely';
import type { Cursor, RealtimeEvent } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { PublishOptions, RealtimeAudience } from '../../core/events.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { realtimeDb, type RealtimeDb } from './repo.ts';

/** An audience as the hub matches it (the stored columns' shape). */
export interface AudienceRow {
  readonly org: string | null;
  readonly users: readonly string[] | null;
  readonly except: string | null;
}

/** What travels on the channel. */
export type ChannelMessage =
  /** Events were stored (committed, not yet numbered): number them (`realtime_assign_seqs`). */
  | { readonly t: 'p' }
  /** Stored events were numbered up to `seq`: fetch them. */
  | { readonly t: 's'; readonly seq: string }
  /** An ephemeral event, whole. */
  | { readonly t: 'e'; readonly a: AudienceRow; readonly e: RealtimeEvent }
  /** Who views `resource` in `org` changed: hubs with local viewers of it recompute and send `viewers`. */
  | { readonly t: 'v'; readonly org: string | null; readonly resource: string }
  /** These users' access changed (the `accessChanged` hook): hubs check their connections' tokens now. */
  | { readonly t: 'a'; readonly users: readonly string[] };

export function audienceRow(audience: RealtimeAudience): AudienceRow {
  const except = audience.except ?? null;
  if ('users' in audience) return { org: audience.org ?? null, users: [...new Set(audience.users)], except };
  return { org: audience.org, users: null, except };
}

/** Whether a connection (its user and current organisation) is in an audience. */
export function inAudience(audience: AudienceRow, userId: string, orgId: string | null): boolean {
  if (audience.except === userId) return false;
  if (audience.users !== null) {
    return audience.users.includes(userId) && (audience.org === null || audience.org === orgId);
  }
  return audience.org !== null && audience.org === orgId;
}

export const encodeCursor = (seq: bigint): Cursor => seq.toString();

/** The seq a client cursor names, or null when it is not one of ours. */
export function decodeCursor(cursor: Cursor): bigint | null {
  return /^\d{1,19}$/.test(cursor) ? BigInt(cursor) : null;
}

/** Local mode's channel: each app's hub, in this process (tests build several apps in one). */
const localBuses = new WeakMap<AppServices, (message: ChannelMessage) => void>();

/** The hub of a local-mode app takes the channel's messages (null: it stopped). */
export function registerLocalBus(services: AppServices, post: ((message: ChannelMessage) => void) | null): void {
  if (post === null) localBuses.delete(services);
  else localBuses.set(services, post);
}

/** Sends `message` on the channel (from `db`'s transaction: this process's hub takes it once that lets go). */
export function notifyChannel(_db: Kysely<CoreTables>, message: ChannelMessage, services: AppServices): Promise<void> {
  localBuses.get(services)?.(message);
  return Promise.resolve();
}

/** The `accessChanged` hook: at commit, every hub checks these users' connections again (./hub.ts). */
export async function accessChanged(
  db: Kysely<CoreTables>,
  userIds: readonly string[],
  services: AppServices,
): Promise<void> {
  const users = [...new Set(userIds)];
  for (let i = 0; i < users.length; i += 100) {
    await notifyChannel(db, { t: 'a', users: users.slice(i, i + 100) }, services);
  }
}

/** The `publishRealtime` hook. */
export async function publish(
  db: Kysely<CoreTables>,
  audience: RealtimeAudience,
  event: RealtimeEvent,
  options: PublishOptions,
  services: AppServices,
): Promise<void> {
  const row = audienceRow(audience);
  if (row.users?.length === 0) return;
  if (options.ephemeral === true) {
    await notifyChannel(db, { t: 'e', a: row, e: event }, services);
    return;
  }
  await realtimeDb(db)
    .insertInto('realtime_events')
    .values({
      org_id: row.org,
      user_ids: row.users === null ? null : [...row.users],
      except_user: row.except,
      event: JSON.stringify(event),
      created_at: services.now(),
    })
    .execute();
  // Tell this process's hub (it fetches after the transaction lets go).
  await notifyChannel(db, { t: 'p' }, services);
}

/**
 * Housekeeping (the `realtime.prune` job): drops events past REALTIME_REPLAY_SECONDS (moving the resync watermark)
 * and connections whose process stopped refreshing them (it died), announcing those users offline.
 */
export async function prune(services: AppServices, staleMs: number): Promise<{ events: number; connections: number }> {
  const db = realtimeDb(services.db);
  const now = services.now();
  const cutoff = new Date(now.getTime() - services.config.REALTIME_REPLAY_SECONDS * 1000);
  const events = await db.transaction().execute(async (trx) => {
    const deleted = await trx.deleteFrom('realtime_events').where('created_at', '<', cutoff).returning('seq').execute();
    if (deleted.length === 0) return 0;
    // Unnumbered rows (no hub ran to number them) were never sent: they move no watermark.
    const highest = deleted.reduce(
      (max, row) => (row.seq !== null && BigInt(row.seq) > max ? BigInt(row.seq) : max),
      0n,
    );
    // A bigint parameter binds as an integer (a text one would always win SQLite's max: text sorts above numbers).
    const through = sql<string>`max(pruned_through, ${highest})`;
    await trx.updateTable('realtime_state').set({ pruned_through: through }).execute();
    return deleted.length;
  });
  const stale = await db
    .deleteFrom('realtime_connections')
    .where('seen_at', '<', new Date(now.getTime() - staleMs))
    .returning(['user_id', 'org_id'])
    .execute();
  for (const gone of stale) await announceIfOffline(db, services, gone.user_id, gone.org_id);
  return { events, connections: stale.length };
}

/** After a connection closed: when the user has none left, tells their organisation they are offline. */
export async function announceIfOffline(
  db: RealtimeDb,
  services: AppServices,
  userId: string,
  orgId: string | null,
): Promise<void> {
  if (orgId === null) return;
  const left = await db
    .selectFrom('realtime_connections')
    .select('id')
    .where('user_id', '=', userId)
    .limit(1)
    .executeTakeFirst();
  if (left !== undefined) return;
  await notifyChannel(
    db,
    {
      t: 'e',
      a: { org: orgId, users: null, except: userId },
      e: { type: 'presence', personId: userId, presence: 'offline' },
    },
    services,
  );
}

/**
 * The `onlineUsers` hook: which of `userIds` hold a live connection (a row their process refreshed within
 * `staleMs`, by the database's clock as the hub writes it; a dead process's rows count as gone before the prune job
 * removes them). System scope: connection rows are the hub's, and presence is the person's own in every
 * organisation; callers pass only people the asker may see.
 */
export async function onlineUsers(
  services: AppServices,
  userIds: readonly string[],
  staleMs: number,
): Promise<ReadonlySet<string>> {
  const ids = [...new Set(userIds.filter(isUuid))];
  if (ids.length === 0) return new Set();
  const rows = await realtimeDb(services.db)
    .selectFrom('realtime_connections')
    .select('user_id')
    .distinct()
    .where('user_id', 'in', ids)
    .where('seen_at', '>=', new Date(Date.now() - staleMs))
    .execute();
  return new Set(rows.map((row) => row.user_id));
}
