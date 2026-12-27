/**
 * The queue's worker (A2b.1): claims ready runs, checks whether each should park instead, runs it through the
 * executor for its kind of work AS its person, renews its lease while it runs, and settles it: done, parked (with
 * the reason), failed, or handed back to the queue when the server stops. A server killed outright settles nothing;
 * its leases expire and the resume sweep (./sweep.ts) gives the runs to the next worker, which resumes each from its
 * last finished step.
 */
import type { ParkReason, RunLease, RunWork } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { ParkCheck } from './park.ts';
import { principalForRun } from './principal.ts';
import { json, ownerOfRow, type WorkRunRow } from './repo.ts';
import { LeaseLost, type PgWorkQueue, type QueueTrx } from './store.ts';

/** Thrown by an executor whose work cannot go on now (a question, a spent pool met mid-run): the run parks. */
export class ParkSignal extends Error {
  readonly reason: ParkReason;
  constructor(reason: ParkReason) {
    super(`parked: ${reason.kind}`);
    this.name = 'ParkSignal';
    this.reason = reason;
  }
}

/**
 * Thrown by an executor whose work cannot START yet (a turn whose session is answering another reply): the run goes
 * back to the queue unfailed, and the claim passes over it until it can (./store.ts › `claim`'s `answering`).
 */
export class RunNotReady extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'RunNotReady';
  }
}

export interface RunContext {
  /** The run as it was claimed (its checkpoint is where to resume). */
  readonly row: WorkRunRow;
  readonly principal: Principal;
  /** Aborted when the lease is lost or the server stops: finish the step or throw. */
  readonly signal: AbortSignal;
  /** Records a finished step, with its effect in the same transaction (exactly once, even across a kill). */
  readonly advance: (step: string, effect?: (trx: QueueTrx) => Promise<void>) => Promise<void>;
  /** What the work answered, for its follow-up run. */
  readonly setResult: (result: string) => Promise<void>;
}

export type RunExecutor = (context: RunContext) => Promise<void>;

export interface RunnerOptions {
  readonly holder: string;
  readonly leaseMs: number;
  readonly pollMs: number;
  readonly concurrency: number;
}

interface Running {
  readonly controller: AbortController;
  done: Promise<void>;
  lease: RunLease;
  stopping: boolean;
}

export class QueueRunner {
  readonly #services: AppServices;
  readonly #queue: PgWorkQueue;
  readonly #executors: ReadonlyMap<RunWork['kind'], RunExecutor>;
  readonly #parkCheck: () => ParkCheck;
  readonly #options: RunnerOptions;
  /** The sessions answering a reply now: their turns that have not started are not claimed (they wait, not fail). */
  readonly #answering: () => ReadonlySet<string>;
  readonly #running = new Map<string, Running>();
  #timer: NodeJS.Timeout | undefined;
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    services: AppServices,
    queue: PgWorkQueue,
    executors: ReadonlyMap<RunWork['kind'], RunExecutor>,
    parkCheck: () => ParkCheck,
    options: RunnerOptions,
    answering: () => ReadonlySet<string> = () => new Set(),
  ) {
    this.#services = services;
    this.#queue = queue;
    this.#executors = executors;
    this.#parkCheck = parkCheck;
    this.#options = options;
    this.#answering = answering;
  }

  start(): void {
    this.#timer = setInterval(() => {
      void this.tick();
    }, this.#options.pollMs);
    this.#timer.unref();
    void this.tick();
  }

  /** Claims as many ready runs as there are free slots. */
  tick(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    this.#ticking ??= this.#fill().finally(() => {
      this.#ticking = null;
    });
    return this.#ticking;
  }

  async #fill(): Promise<void> {
    while (!this.#stopped && this.#running.size < this.#options.concurrency) {
      let row: WorkRunRow | null;
      try {
        row = await this.#queue.claim(this.#options.holder, this.#options.leaseMs, this.#answering());
      } catch (error) {
        this.#services.log.warn({ err: error }, 'work-queue: could not claim a run');
        return;
      }
      if (row === null) return;
      this.#begin(row);
    }
  }

  #begin(row: WorkRunRow): void {
    const controller = new AbortController();
    const lease: RunLease = {
      runId: row.id,
      holder: this.#options.holder,
      expiresAt: row.lease_expires_at?.getTime() ?? 0,
    };
    const entry: Running = { controller, lease, stopping: false, done: Promise.resolve() };
    const beat = setInterval(
      () => {
        this.#queue.heartbeat(entry.lease, this.#options.leaseMs).then(
          (renewed) => {
            entry.lease = renewed;
          },
          (error: unknown) => {
            if (error instanceof LeaseLost) controller.abort(error);
          },
        );
      },
      Math.max(50, Math.floor(this.#options.leaseMs / 3)),
    );
    beat.unref();
    this.#running.set(row.id, entry);
    entry.done = this.#execute(row, entry).finally(() => {
      clearInterval(beat);
      this.#running.delete(row.id);
      void this.tick();
    });
  }

  async #execute(row: WorkRunRow, entry: Running): Promise<void> {
    const leaseNow = (): RunLease => entry.lease;
    try {
      const reason = await this.#parkCheck()(row);
      if (reason !== null) {
        await this.#queue.park(leaseNow(), reason);
        return;
      }
      const work = json(row.work);
      const executor = this.#executors.get(work.kind);
      if (executor === undefined) {
        await this.#queue.fail(leaseNow(), `nothing on this server runs ${work.kind} work`);
        return;
      }
      const principal = await principalForRun(this.#services, ownerOfRow(row), row.id);
      await executor({
        row,
        principal,
        signal: entry.controller.signal,
        advance: (step, effect) => this.#queue.advance(leaseNow(), step, effect),
        setResult: (result) => this.#queue.setResult(leaseNow(), result),
      });
      await this.#queue.complete(leaseNow());
    } catch (error) {
      await this.#settle(row, leaseNow(), entry, error);
    }
  }

  async #settle(row: WorkRunRow, lease: RunLease, entry: Running, error: unknown): Promise<void> {
    if (error instanceof LeaseLost || entry.controller.signal.reason instanceof LeaseLost) return;
    try {
      if (error instanceof ParkSignal) await this.#queue.park(lease, error.reason);
      else if (this.#stopped || entry.stopping || error instanceof RunNotReady) await this.#queue.release(lease);
      else {
        const message = error instanceof Error ? error.message : String(error);
        await this.#queue.fail(lease, message);
      }
    } catch (settleError) {
      if (!(settleError instanceof LeaseLost)) {
        this.#services.log.warn({ err: settleError, runId: row.id }, 'work-queue: could not settle a run');
      }
    }
  }

  /** How many runs this worker holds now. */
  get busy(): number {
    return this.#running.size;
  }

  /** Stops claiming, asks every run to stop at its next step, and hands what is left back to the queue. */
  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#timer);
    for (const entry of this.#running.values()) {
      entry.stopping = true;
      entry.controller.abort(new Error('the server is stopping'));
    }
    await Promise.allSettled([...this.#running.values()].map((entry) => entry.done));
  }
}
