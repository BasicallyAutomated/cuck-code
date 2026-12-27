/**
 * The durable queue (A2b.1; both dialects, L.6): the runtime's `QueuePort` over `work_runs` (./repo.ts), in system scope
 * (the workers claim across people; every endpoint reads through the person's row-level-security transaction).
 *
 *  - `claim` is ONE compare-and-swap: `update … where id = (select … for update skip locked)`, so two workers in two
 *    processes never take the same run. On SQLite (local mode) it is the same `update … returning` without the lock:
 *    one process, one connection, one writer.
 *  - Every write a worker makes is FENCED on its lease (`holder` and `lease_expires_at > now`): a worker whose lease
 *    expired (it hung, or the resume sweep gave the run to another) is told `LeaseLost` and writes nothing.
 *  - `advance` commits a step's effect and the checkpoint that records it in one transaction, so a worker killed
 *    mid-queue never leaves an effect without its checkpoint (the step is redone) or a checkpoint without its effect.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import {
  canMove,
  type LedgerContext,
  type ParkReason,
  type RunBudget,
  type RunLease,
  type RunState,
  type RunWork,
} from '@cuckcode/agent-runtime';
import type { CoreTables, Db } from '../../core/db/database.ts';
import { json, workQueueDb, type FollowUp, type RunOwner, type WorkRunRow } from './repo.ts';

/** A worker's lease is gone: it writes nothing more for that run. */
export class LeaseLost extends Error {
  constructor(runId: string) {
    super(`the lease on run ${runId} was lost`);
    this.name = 'LeaseLost';
  }
}

/** A move the run's state machine refuses (RUN_TRANSITIONS). */
export class RunStateRefused extends Error {
  constructor(from: RunState, to: RunState) {
    super(`a run cannot move from ${from} to ${to}`);
    this.name = 'RunStateRefused';
  }
}

export interface EnqueueRequest {
  readonly owner: RunOwner;
  readonly projectId: string;
  readonly work: RunWork;
  readonly ledger: LedgerContext;
  readonly budget: RunBudget;
  readonly priority?: number;
  /** While a run with this key exists for the person, enqueueing again answers that run (once per event or slot). */
  readonly dedupeKey?: string;
  readonly namedAccountId?: string | null;
  readonly followUp?: FollowUp | null;
}

/** A step's transaction (the core handle: a module widens it with its own `…Db(trx)`). */
export type QueueTrx = Transaction<CoreTables>;

const ERROR_LIMIT = 2_000;
const NONE: ReadonlySet<string> = new Set();

export class PgWorkQueue {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date) {
    this.#db = db;
    this.#now = now;
  }

  protected get db() {
    return workQueueDb(this.#db);
  }

  protected now(): Date {
    return this.#now();
  }

  /** Enqueues `request` (system scope: a trigger, a follow-up or a request on the person's behalf). */
  async enqueue(request: EnqueueRequest, trx?: Kysely<CoreTables>): Promise<WorkRunRow> {
    const db = trx === undefined ? this.db : workQueueDb(trx);
    const at = this.now();
    const inserted = await db
      .insertInto('work_runs')
      .values({
        id: randomUUID(),
        user_id: request.owner.userId,
        org_id: request.owner.orgId,
        project_id: request.projectId,
        work: JSON.stringify(request.work),
        state: 'queued',
        ledger: JSON.stringify(request.ledger),
        budget: JSON.stringify(request.budget),
        parked: null,
        named_account_id: request.namedAccountId ?? null,
        checkpoint: null,
        result: null,
        follow_up:
          request.followUp === undefined || request.followUp === null ? null : JSON.stringify(request.followUp),
        priority: request.priority ?? 0,
        attempts: 0,
        error: null,
        dedupe_key: request.dedupeKey ?? null,
        holder: null,
        lease_expires_at: null,
        enqueued_at: at,
        updated_at: at,
      })
      .onConflict((conflict) =>
        conflict.columns(['user_id', 'dedupe_key']).where('dedupe_key', 'is not', null).doNothing(),
      )
      .returningAll()
      .executeTakeFirst();
    if (inserted !== undefined) return inserted;
    const existing = await db
      .selectFrom('work_runs')
      .selectAll()
      .where('user_id', '=', request.owner.userId)
      .where('dedupe_key', '=', request.dedupeKey ?? '')
      .executeTakeFirstOrThrow();
    return existing;
  }

  /**
   * The next ready run for `holder`, claimed in one compare-and-swap; null when none is ready. `answering`: sessions
   * answering a reply now, whose turns that have not started wait (./waits.ts).
   */
  async claim(holder: string, leaseMs: number, answering: ReadonlySet<string> = NONE): Promise<WorkRunRow | null> {
    const now = this.now();
    const row = await this.db
      .updateTable('work_runs')
      .set({
        state: 'running',
        holder,
        lease_expires_at: new Date(now.getTime() + leaseMs),
        attempts: sql<number>`attempts + 1`,
        updated_at: now,
      })
      .where('id', '=', this.#next(answering))
      .where('state', 'in', ['queued', 'resumed'])
      .returningAll()
      .executeTakeFirst();
    return row ?? null;
  }

  /**
   * The next ready run's id, as the claim's subquery. The old hosted database locks it (`for update skip locked`), so a second worker
   * skips to the next run; SQLite has one writer (local mode is one process and every statement runs on its one
   * connection), so the `update … where id = (select …) and state in (…) returning` is already one step there.
   * A turn that has not started, for a session in `answering`, is not ready: it waits for the session to be idle.
   */
  #next(answering: ReadonlySet<string>) {
    let next = this.db.selectFrom('work_runs').select('id').where('state', 'in', ['queued', 'resumed']);
    if (answering.size > 0)
      next = next.where((eb) =>
        eb.not(
          eb.and([
            eb(sql<string>`work ->> 'kind'`, '=', 'turn'),
            eb('checkpoint', 'is', null),
            eb(sql<string>`work ->> 'sessionId'`, 'in', [...answering]),
          ]),
        ),
      );
    return next.orderBy('priority', 'desc').orderBy('enqueued_at').orderBy('id').limit(1);
  }

  /** Runs `fn` with the run's row locked, only while `lease` holds; `LeaseLost` otherwise (nothing is written). */
  async fenced<T>(lease: RunLease, fn: (trx: QueueTrx, row: WorkRunRow) => Promise<T>): Promise<T> {
    return this.#db.transaction().execute(async (trx) => {
      const fence = workQueueDb(trx)
        .selectFrom('work_runs')
        .selectAll()
        .where('id', '=', lease.runId)
        .where('holder', '=', lease.holder)
        .where('state', '=', 'running')
        .where('lease_expires_at', '>', this.now());
      // SQLite: the transaction is the lock (one writer, one connection); the old hosted database locks the row.
      const row = await fence.executeTakeFirst();
      if (row === undefined) throw new LeaseLost(lease.runId);
      return fn(trx, row);
    });
  }

  async heartbeat(lease: RunLease, leaseMs: number, checkpoint?: string): Promise<RunLease> {
    const expiresAt = this.now().getTime() + leaseMs;
    await this.fenced(lease, (trx) =>
      workQueueDb(trx)
        .updateTable('work_runs')
        .set({
          lease_expires_at: new Date(expiresAt),
          updated_at: this.now(),
          ...(checkpoint === undefined ? {} : { checkpoint }),
        })
        .where('id', '=', lease.runId)
        .execute(),
    );
    return { ...lease, expiresAt };
  }

  /** A step's effect and its checkpoint, in one transaction fenced on the lease. */
  async advance(lease: RunLease, checkpoint: string, effect?: (trx: QueueTrx) => Promise<void>): Promise<void> {
    await this.fenced(lease, async (trx) => {
      await effect?.(trx);
      await workQueueDb(trx)
        .updateTable('work_runs')
        .set({ checkpoint, updated_at: this.now() })
        .where('id', '=', lease.runId)
        .execute();
    });
  }

  async setResult(lease: RunLease, result: string): Promise<void> {
    await this.fenced(lease, (trx) =>
      workQueueDb(trx)
        .updateTable('work_runs')
        .set({ result, updated_at: this.now() })
        .where('id', '=', lease.runId)
        .execute(),
    );
  }

  async #move(lease: RunLease, to: RunState, patch: { parked?: ParkReason; error?: string }): Promise<WorkRunRow> {
    return this.fenced(lease, async (trx, row) => {
      if (!canMove(row.state, to)) throw new RunStateRefused(row.state, to);
      const updated = await workQueueDb(trx)
        .updateTable('work_runs')
        .set({
          state: to,
          holder: null,
          lease_expires_at: null,
          parked: patch.parked === undefined ? null : JSON.stringify(patch.parked),
          ...(patch.error === undefined ? {} : { error: patch.error.slice(0, ERROR_LIMIT) }),
          updated_at: this.now(),
        })
        .where('id', '=', lease.runId)
        .returningAll()
        .executeTakeFirstOrThrow();
      if (to === 'done' && row.follow_up !== null) {
        const followUp = json(row.follow_up);
        await this.enqueue(
          {
            owner: { userId: row.user_id, orgId: row.org_id },
            projectId: row.project_id,
            work: followUp.work,
            ledger: followUp.ledger,
            budget: json(row.budget),
            dedupeKey: followUp.dedupeKey,
          },
          trx,
        );
      }
      return updated;
    });
  }

  park(lease: RunLease, reason: ParkReason): Promise<WorkRunRow> {
    return this.#move(lease, 'parked', { parked: reason });
  }

  complete(lease: RunLease): Promise<WorkRunRow> {
    return this.#move(lease, 'done', {});
  }

  fail(lease: RunLease, error: string): Promise<WorkRunRow> {
    return this.#move(lease, 'failed', { error });
  }

  /** Hands a running run back to the queue (a drain): the next worker resumes it from its checkpoint. */
  release(lease: RunLease): Promise<WorkRunRow> {
    return this.#move(lease, 'queued', {});
  }

  /**
   * A parked run that nothing will ever release (its person's inbox item is gone or closed) ends as `failed`, saying why:
   * nothing restarts on its own, and the session takes the person's next message. Null when it is not parked any more.
   */
  async endParked(runId: string, error: string): Promise<WorkRunRow | null> {
    const row = await this.db
      .updateTable('work_runs')
      .set({ state: 'failed', parked: null, error, updated_at: this.now() })
      .where('id', '=', runId)
      .where('state', '=', 'parked')
      .returningAll()
      .executeTakeFirst();
    return row ?? null;
  }

  /** A parked run becomes `resumed` (claimable again); null when it is not parked (any more). */
  async resume(runId: string, trx?: Kysely<CoreTables>): Promise<WorkRunRow | null> {
    const row = await (trx === undefined ? this.db : workQueueDb(trx))
      .updateTable('work_runs')
      .set({ state: 'resumed', parked: null, updated_at: this.now() })
      .where('id', '=', runId)
      .where('state', '=', 'parked')
      .returningAll()
      .executeTakeFirst();
    return row ?? null;
  }

  async get(runId: string): Promise<WorkRunRow | null> {
    return (await this.db.selectFrom('work_runs').selectAll().where('id', '=', runId).executeTakeFirst()) ?? null;
  }

  async list(filter: {
    readonly projectId?: string;
    readonly states?: readonly RunState[];
    readonly limit: number;
  }): Promise<WorkRunRow[]> {
    let query = this.db.selectFrom('work_runs').selectAll();
    if (filter.projectId !== undefined) query = query.where('project_id', '=', filter.projectId);
    if (filter.states !== undefined && filter.states.length > 0) query = query.where('state', 'in', filter.states);
    return query.orderBy('enqueued_at', 'desc').orderBy('id', 'desc').limit(filter.limit).execute();
  }

  /** After a restart (and every sweep): each `running` run whose lease expired goes back to `queued`. */
  async recover(now: Date): Promise<number> {
    const rows = await this.db
      .updateTable('work_runs')
      .set({ state: 'queued', holder: null, lease_expires_at: null, updated_at: now })
      .where('state', '=', 'running')
      .where('lease_expires_at', '<=', now)
      .returning('id')
      .execute();
    return rows.length;
  }
}
