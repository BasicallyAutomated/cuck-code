/**
 * The link outbox (moved from server/features/hub-link/outbox.ts and made dialect-free, L.19): rows for a hub (spend,
 * insights, audit, attention) kept here while it cannot be reached, delivered AT LEAST ONCE when it can, and never
 * twice to the hub's books, because each row's id is the hub's idempotency key (it keeps every id once).
 *
 *  - Producers call `enqueueLinkRow` in their own transaction with a `dedupeKey` of their own: one row per producer
 *    event, so a producer that retries adds nothing.
 *  - A drain CLAIMS a batch (a token and a lease), sends it OUTSIDE any transaction, then marks the rows the hub's
 *    receipt names delivered, or releases them with the error. Claimed rows are skipped by every other drain until
 *    the lease ends, so two drains never send one row at once; a drain that dies mid-send leaves its claim to expire,
 *    and the rows go again (that is the at-least-once).
 *  - The claim is one statement (`update … where id in (select … limit n) returning`: SQLite has one writer, so it
 *    is atomic). Nothing holds a transaction open across the network: on SQLite that would stop every other
 *    query of the app while the hub answers.
 *
 * The table is `link_outbox` (created by its user's migration: server/features/app-link/migrations).
 */
import { randomUUID } from 'node:crypto';
import { sql, type Generated, type Kysely } from 'kysely';
import type { CoreTables } from '../db/database.ts';
import { pruneInWindows } from '../jobs/prune.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type LinkOutboxTables = {
  link_outbox: {
    id: Generated<string>;
    link_id: string;
    kind: string;
    occurred_at: Date;
    payload: string;
    dedupe_key: string;
    created_at: Generated<Date>;
    attempts: Generated<number>;
    last_error: string | null;
    claim_token: string | null;
    claimed_until: Date | null;
    delivered_at: Date | null;
  };
};

export type LinkOutboxDb = Kysely<CoreTables & LinkOutboxTables>;
export const linkOutboxDb = (db: Kysely<CoreTables>): LinkOutboxDb => db.$extendTables<LinkOutboxTables>();

/** The outbox's rules as one replaceable table (a proof swaps one for a mutant; production never does). */
export interface LinkOutboxSeams {
  /** Whether a claim skips rows another drain holds a live claim on (always). */
  respectClaims(): boolean;
}
const realSeams = (): LinkOutboxSeams => ({ respectClaims: () => true });
export const linkOutboxSeams: LinkOutboxSeams = realSeams();
export function resetLinkOutboxSeams(): void {
  Object.assign(linkOutboxSeams, realSeams());
}

export const LINK_OUTBOX_BATCH = 100;
/** How long a claim holds: longer than one delivery's timeout, so a live send is never re-claimed. */
export const LINK_CLAIM_LEASE_MS = 60_000;

export interface NewLinkRow {
  readonly kind: string;
  readonly occurredAt: Date;
  readonly payload: unknown;
  /** The producer's own key for this event (`ledger:<id>`): a second enqueue with it adds nothing. */
  readonly dedupeKey: string;
}

export interface LinkOutboxRow {
  readonly id: string;
  readonly kind: string;
  readonly occurredAt: Date;
  readonly payload: unknown;
  readonly dedupeKey: string;
  readonly attempts: number;
}

/** Keeps a row for `linkId`; false when one with its dedupe key is already kept. */
export async function enqueueLinkRow(db: Kysely<CoreTables>, linkId: string, row: NewLinkRow): Promise<boolean> {
  const result = await linkOutboxDb(db)
    .insertInto('link_outbox')
    .values({
      id: randomUUID(),
      link_id: linkId,
      kind: row.kind,
      occurred_at: row.occurredAt,
      payload: JSON.stringify(row.payload),
      dedupe_key: row.dedupeKey,
      last_error: null,
      claim_token: null,
      claimed_until: null,
      delivered_at: null,
    })
    .onConflict((oc) => oc.columns(['link_id', 'dedupe_key']).doNothing())
    .executeTakeFirst();
  return (result.numInsertedOrUpdatedRows ?? 0n) > 0n;
}

interface RawRow {
  readonly id: string;
  readonly kind: string;
  readonly occurred_at: Date;
  readonly payload: string;
  readonly dedupe_key: string;
  readonly attempts: number;
  readonly created_at: Date;
}

const toRow = (row: RawRow): LinkOutboxRow => ({
  id: row.id,
  kind: row.kind,
  occurredAt: row.occurred_at instanceof Date ? row.occurred_at : new Date(row.occurred_at),
  payload: typeof row.payload === 'string' ? (JSON.parse(row.payload) as unknown) : row.payload,
  dedupeKey: row.dedupe_key,
  attempts: row.attempts,
});

const COLUMNS = ['id', 'kind', 'occurred_at', 'payload', 'dedupe_key', 'attempts', 'created_at'] as const;

export interface ClaimOptions {
  readonly now: Date;
  readonly limit?: number;
  readonly leaseMs?: number;
}

/** Claims up to `limit` pending rows of `linkId` that no live claim holds; answers them with the claim's token. */
export async function claimLinkRows(
  db: Kysely<CoreTables>,
  linkId: string,
  options: ClaimOptions,
): Promise<{ readonly token: string; readonly rows: readonly LinkOutboxRow[] }> {
  const token = randomUUID();
  const limit = options.limit ?? LINK_OUTBOX_BATCH;
  const until = new Date(options.now.getTime() + (options.leaseMs ?? LINK_CLAIM_LEASE_MS));
  const respect = linkOutboxSeams.respectClaims();
  const pending = (q: LinkOutboxDb) =>
    q
      .selectFrom('link_outbox')
      .select('id')
      .where('link_id', '=', linkId)
      .where('delivered_at', 'is', null)
      .$if(respect, (s) =>
        s.where((eb) => eb.or([eb('claimed_until', 'is', null), eb('claimed_until', '<=', options.now)])),
      )
      .orderBy('created_at')
      .orderBy('id')
      .limit(limit);
  const raw: readonly RawRow[] = await linkOutboxDb(db)
    .updateTable('link_outbox')
    .set({ claim_token: token, claimed_until: until })
    .where('id', 'in', pending(linkOutboxDb(db)))
    .returning(COLUMNS)
    .execute();
  const sorted = [...raw].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id.localeCompare(b.id),
  );
  return { token, rows: sorted.map(toRow) };
}

/** Marks the claimed rows the hub's receipt named delivered (only under this claim's token). */
export async function markLinkRowsDelivered(
  db: Kysely<CoreTables>,
  token: string,
  ids: readonly string[],
  at: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await linkOutboxDb(db)
    .updateTable('link_outbox')
    .set({ delivered_at: at, claim_token: null, claimed_until: null, last_error: null })
    .where('claim_token', '=', token)
    .where('id', 'in', ids)
    .execute();
}

/** Gives a claim's undelivered rows back, with the error and one more attempt counted. */
export async function releaseLinkRows(db: Kysely<CoreTables>, token: string, error: string | null): Promise<void> {
  await linkOutboxDb(db)
    .updateTable('link_outbox')
    .set((eb) => ({
      claim_token: null,
      claimed_until: null,
      attempts: eb('attempts', '+', 1),
      ...(error === null ? {} : { last_error: error.slice(0, 300) }),
    }))
    .where('claim_token', '=', token)
    .where('delivered_at', 'is', null)
    .execute();
}

export type LinkDrainOutcome =
  | { readonly ok: true; readonly delivered: number }
  | { readonly ok: false; readonly delivered: number; readonly error: string };

export interface DrainOptions {
  readonly now: () => Date;
  readonly limit?: number;
  readonly leaseMs?: number;
}

/**
 * Sends `linkId`'s pending rows, a claimed batch at a time, until none is left or the hub fails. `deliver` answers
 * the ids the hub now holds; rows it does not name stay pending (sent again later).
 */
export async function drainLinkOutbox(
  db: Kysely<CoreTables>,
  linkId: string,
  deliver: (rows: readonly LinkOutboxRow[]) => Promise<readonly string[]>,
  options: DrainOptions,
): Promise<LinkDrainOutcome> {
  let delivered = 0;
  for (;;) {
    const { token, rows } = await claimLinkRows(db, linkId, {
      now: options.now(),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
    });
    if (rows.length === 0) return { ok: true, delivered };
    let accepted: readonly string[];
    try {
      const ids = new Set(rows.map((row) => row.id));
      accepted = (await deliver(rows)).filter((id) => ids.has(id));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'delivery failed';
      await releaseLinkRows(db, token, message);
      return { ok: false, delivered, error: message.slice(0, 300) };
    }
    await markLinkRowsDelivered(db, token, accepted, options.now());
    await releaseLinkRows(db, token, null);
    delivered += accepted.length;
    // The hub took none of a full batch: it would be sent again at once, so stop for this round.
    if (accepted.length === 0 || rows.length < (options.limit ?? LINK_OUTBOX_BATCH)) return { ok: true, delivered };
  }
}

/** Rows waiting for `linkId`. */
export async function pendingLinkRows(db: Kysely<CoreTables>, linkId: string): Promise<number> {
  const row = await linkOutboxDb(db)
    .selectFrom('link_outbox')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('link_id', '=', linkId)
    .where('delivered_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** Forgets every row of `linkId` (unlink). */
export async function clearLinkOutbox(db: Kysely<CoreTables>, linkId: string): Promise<void> {
  await linkOutboxDb(db).deleteFrom('link_outbox').where('link_id', '=', linkId).execute();
}

/**
 * Delivered rows are kept this long, then pruned (`core.housekeeping`). Never less than the relaunch sweep's window
 * (server/features/activity-recording/sweep.ts › SWEEP_DAYS, 7): the sweep keeps every event of that window again and
 * a kept row is what makes that a no-op. A row delivered before the cutoff happened before it, outside the window.
 */
export const LINK_DELIVERED_KEEP_DAYS = 7;

/** Deletes rows delivered more than LINK_DELIVERED_KEEP_DAYS ago, a window at a time (none without the table). */
export async function pruneDeliveredLinkRows(
  db: Kysely<CoreTables>,
  now = new Date(),
  windowRows?: number,
): Promise<{ readonly deleted: number; readonly windows: number }> {
  const { rows } = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name = 'link_outbox'`.execute(db);
  if ((rows[0]?.n ?? 0) === 0) return { deleted: 0, windows: 0 };
  const cutoff = new Date(now.getTime() - LINK_DELIVERED_KEEP_DAYS * 86_400_000);
  return pruneInWindows(db, {
    table: 'link_outbox',
    deletable: sql`delivered_at is not null and delivered_at < ${cutoff}`,
    createdBefore: cutoff,
    ...(windowRows === undefined ? {} : { windowRows }),
  });
}
