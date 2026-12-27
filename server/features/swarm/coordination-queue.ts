/**
 * The swarm's work queue (L.23 part 1; ./migrations/0002_swarm_work.sql): work posted on THIS instance for any
 * agent session in the swarm to take, this instance's own sessions and a paired instance's alike. Each instance keeps
 * its own items: another instance's session reaches them only through the coordination channel (./coordination.ts),
 * and every write it asks for is made here, by the same rules as a local one.
 *
 *  - `claim` is ONE compare-and-swap: the update sets the holder only where the item is `queued` or its last
 *    holder's lease has run out, and answers the row it changed. Two sessions asking at once (one here, one on a
 *    peer) never both get it; the second is told who holds it.
 *  - Every later write by the holder (renew, done, release) is FENCED on its holder and an unexpired lease: a
 *    session whose lease ran out (it hung, or another took the item since) writes nothing.
 *  - Taking an item is a claim, not an authorisation: what the session then does, it does under its own mode, its own
 *    machine and that machine's ceiling.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type SwarmWorkTables = {
  swarm_work_items: {
    id: string;
    title: string;
    detail: string;
    posted_by: string;
    posted_from: string;
    state: string;
    holder: string | null;
    holder_name: string | null;
    lease_expires_at: Date | null;
    claims: number;
    result: string | null;
    created_at: Date;
    updated_at: Date;
  };
};

export type SwarmWorkDb = Kysely<SwarmWorkTables>;
type Row = SwarmWorkTables['swarm_work_items'];

export const WORK_LEASE_MS = 10 * 60_000;
export const MAX_WORK_TITLE = 200;
export const MAX_WORK_DETAIL = 4000;
export const MAX_OPEN_WORK = 500;

export type SwarmWorkState = 'queued' | 'claimed' | 'done';

/** An item as the swarm sees it (times as ISO strings: it crosses the channel). */
export interface SwarmWorkItem {
  readonly id: string;
  /** The instance whose queue holds it. */
  readonly instanceId: string;
  readonly title: string;
  readonly detail: string;
  readonly postedBy: string;
  readonly postedFrom: string;
  readonly state: SwarmWorkState;
  readonly holder: string | null;
  readonly holderName: string | null;
  readonly leaseExpiresAt: string | null;
  readonly claims: number;
  readonly result: string | null;
  readonly createdAt: string;
}

/** Who takes an item: a session, on this instance or a peer (`<instanceId>/<sessionId>`), and its name. */
export interface WorkHolder {
  readonly instanceId: string;
  readonly sessionId: string;
  readonly name: string;
}

export const holderKey = (holder: WorkHolder): string => `${holder.instanceId}/${holder.sessionId}`;

export class WorkRefused extends Error {
  override readonly name = 'WorkRefused';
  readonly code: 'not_found' | 'conflict' | 'invalid';
  /** The item as it stands, when it is held by another (who holds it, until when). */
  readonly item: SwarmWorkItem | null;
  constructor(code: WorkRefused['code'], message: string, item: SwarmWorkItem | null = null) {
    super(message);
    this.code = code;
    this.item = item;
  }
}

const asState = (value: string): SwarmWorkState => (value === 'claimed' || value === 'done' ? value : 'queued');
const iso = (value: Date | null): string | null => (value === null ? null : new Date(value).toISOString());

export class SwarmWorkQueue {
  readonly #db: SwarmWorkDb;
  readonly #now: () => Date;
  readonly #instanceId: string;

  constructor(db: SwarmWorkDb, now: () => Date, instanceId: string) {
    this.#db = db;
    this.#now = now;
    this.#instanceId = instanceId;
  }

  #item(row: Row): SwarmWorkItem {
    return {
      id: row.id,
      instanceId: this.#instanceId,
      title: row.title,
      detail: row.detail,
      postedBy: row.posted_by,
      postedFrom: row.posted_from,
      state: asState(row.state),
      holder: row.holder,
      holderName: row.holder_name,
      leaseExpiresAt: iso(row.lease_expires_at),
      claims: row.claims,
      result: row.result,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  /** Posts an item to this instance's queue. */
  async post(input: {
    readonly title: string;
    readonly detail?: string;
    readonly postedBy: string;
    readonly postedFrom: string;
  }): Promise<SwarmWorkItem> {
    const title = input.title.trim();
    const detail = (input.detail ?? '').trim();
    if (title === '' || title.length > MAX_WORK_TITLE)
      throw new WorkRefused('invalid', `a title is 1 to ${String(MAX_WORK_TITLE)} characters`);
    if (detail.length > MAX_WORK_DETAIL)
      throw new WorkRefused('invalid', `the detail is at most ${String(MAX_WORK_DETAIL)} characters`);
    const open = await this.#db
      .selectFrom('swarm_work_items')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('state', '!=', 'done')
      .executeTakeFirstOrThrow();
    if (Number(open.n) >= MAX_OPEN_WORK)
      throw new WorkRefused('conflict', 'this queue is full: finish or remove some work first');
    const now = this.#now();
    const row = await this.#db
      .insertInto('swarm_work_items')
      .values({
        id: `w_${randomUUID().replace(/-/g, '').slice(0, 24)}`,
        title,
        detail,
        posted_by: input.postedBy.slice(0, 200) || 'someone',
        posted_from: input.postedFrom,
        state: 'queued',
        holder: null,
        holder_name: null,
        lease_expires_at: null,
        claims: 0,
        result: null,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.#item(row);
  }

  async get(id: string): Promise<SwarmWorkItem | null> {
    const row = await this.#db.selectFrom('swarm_work_items').selectAll().where('id', '=', id).executeTakeFirst();
    return row === undefined ? null : this.#item(row);
  }

  /** The newest items first; `open`: only what is not done. */
  async list(options: { readonly open?: boolean; readonly limit?: number } = {}): Promise<readonly SwarmWorkItem[]> {
    let query = this.#db.selectFrom('swarm_work_items').selectAll();
    if (options.open === true) query = query.where('state', '!=', 'done');
    const rows = await query
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(Math.min(Math.max(options.limit ?? 50, 1), 200))
      .execute();
    return rows.map((row) => this.#item(row));
  }

  /**
   * Takes item `id` for `holder`, in ONE conditional update: only an item that is queued, or whose holder's lease ran
   * out, changes. Refused `conflict` (with who holds it) when another session has it, `not_found` when there is none.
   */
  async claim(id: string, holder: WorkHolder, leaseMs = WORK_LEASE_MS): Promise<SwarmWorkItem> {
    const now = this.#now();
    const row = await this.#db
      .updateTable('swarm_work_items')
      .set((eb) => ({
        state: 'claimed',
        holder: holderKey(holder),
        holder_name: holder.name.slice(0, 200),
        lease_expires_at: new Date(now.getTime() + leaseMs),
        claims: eb('claims', '+', 1),
        updated_at: now,
      }))
      .where('id', '=', id)
      .where((eb) =>
        eb.or([eb('state', '=', 'queued'), eb.and([eb('state', '=', 'claimed'), eb('lease_expires_at', '<=', now)])]),
      )
      .returningAll()
      .executeTakeFirst();
    if (row !== undefined) return this.#item(row);
    const current = await this.get(id);
    if (current === null) throw new WorkRefused('not_found', 'there is no such work in this queue');
    if (current.state === 'done') throw new WorkRefused('conflict', 'that work is already done', current);
    throw new WorkRefused('conflict', `${current.holderName ?? 'another session'} has taken that work`, current);
  }

  /** The holder's write, fenced: nothing changes unless `holder` holds `id` with a lease that has not run out. */
  async #fenced(
    id: string,
    holder: WorkHolder,
    change: Partial<Pick<Row, 'state' | 'holder' | 'holder_name' | 'lease_expires_at' | 'result'>>,
  ): Promise<SwarmWorkItem> {
    const now = this.#now();
    const row = await this.#db
      .updateTable('swarm_work_items')
      .set({ ...change, updated_at: now })
      .where('id', '=', id)
      .where('state', '=', 'claimed')
      .where('holder', '=', holderKey(holder))
      .where('lease_expires_at', '>', now)
      .returningAll()
      .executeTakeFirst();
    if (row !== undefined) return this.#item(row);
    const current = await this.get(id);
    if (current === null) throw new WorkRefused('not_found', 'there is no such work in this queue');
    throw new WorkRefused('conflict', 'you no longer hold that work (it ran out, or another session took it)', current);
  }

  /** Keeps the item another `leaseMs`. */
  renew(id: string, holder: WorkHolder, leaseMs = WORK_LEASE_MS): Promise<SwarmWorkItem> {
    return this.#fenced(id, holder, { lease_expires_at: new Date(this.#now().getTime() + leaseMs) });
  }

  /** Finished: the item is done, with what the session says it did. */
  complete(id: string, holder: WorkHolder, result: string): Promise<SwarmWorkItem> {
    return this.#fenced(id, holder, {
      state: 'done',
      lease_expires_at: null,
      result: result.trim().slice(0, MAX_WORK_DETAIL),
    });
  }

  /** Given back: queued again for anyone. */
  release(id: string, holder: WorkHolder): Promise<SwarmWorkItem> {
    return this.#fenced(id, holder, { state: 'queued', holder: null, holder_name: null, lease_expires_at: null });
  }
}
