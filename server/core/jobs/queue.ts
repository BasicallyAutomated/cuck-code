/**
 * A job queue on the app's SQLite file (no Redis): `enqueue` inserts a row — inside the caller's transaction, so a job
 * exists only if the work that asked for it commits (an outbox) — and `JobWorker`, an in-process scheduler, claims
 * ready rows with one `update … returning` (SQLite has one writer, so two claims never take the same job).
 *
 *  - A job runs at least once: a worker that dies mid-job leaves it `running`; after `visibilityMs` another worker
 *    takes it again; when that was its last attempt it is `failed` instead (a job that kills its worker stops). Make
 *    handlers idempotent (a dedupe key, an upsert, a "done" check).
 *  - A failure retries with exponential backoff until `maxAttempts`, then the job is `failed` (kept for inspection).
 *  - `dedupeKey`: while a job of the same type and key is pending or running, enqueueing another is a no-op.
 *  - The enqueuing request's trace (W3C traceparent) travels with the job, so its logs join the request's trace.
 *
 * Handlers are registered per module (`ServerModule.jobs`, type names `<module>.<what>`).
 */
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/database.ts';

export interface JobContext {
  readonly id: string;
  readonly type: string;
  /** 1 on the first run. */
  readonly attempt: number;
  readonly traceParent: string | null;
  readonly log: FastifyBaseLogger;
  /** Aborted when the worker stops (finish quickly or throw). */
  readonly signal: AbortSignal;
}

export type JobHandler = (payload: unknown, context: JobContext) => Promise<void>;

export interface EnqueueOptions {
  readonly runAt?: Date;
  readonly maxAttempts?: number;
  readonly dedupeKey?: string;
  readonly traceParent?: string | null;
}

/** Adds a job. Pass the request's transaction so the job commits (or not) with the work that asked for it. */
export async function enqueue<T>(
  db: Kysely<T>,
  type: string,
  payload: unknown,
  options: EnqueueOptions = {},
): Promise<void> {
  // 5: the column's default. `on conflict do nothing`: the dedupe index (pending or running) holds the key.
  await sql`insert into jobs (type, payload, dedupe_key, trace_parent, run_at, max_attempts)
    values (${type}, ${JSON.stringify(payload ?? {})}, ${options.dedupeKey ?? null}, ${options.traceParent ?? null},
      coalesce(${options.runAt ?? null}, now()), ${options.maxAttempts ?? 5})
    on conflict do nothing`.execute(db);
}

export interface JobWorkerOptions {
  readonly db: Db;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly log: FastifyBaseLogger;
  readonly concurrency?: number;
  readonly pollMs?: number;
  /** A `running` job older than this is taken again (its worker died). Default 5 minutes. */
  readonly visibilityMs?: number;
  /** Backoff before attempt n+1, in ms. Default 2^n seconds, capped at an hour. */
  readonly backoffMs?: (attempt: number) => number;
  /** The stall watch's tick, and how late a tick is reported as a frozen loop. Default 1 s and 2 s (tests shorten them). */
  readonly stallTickMs?: number;
  readonly stallReportMs?: number;
}

const STALL_TICK_MS = 1000;
const STALL_REPORT_MS = 2000;
/** A job that takes longer than this, start to end, is logged with its time (`job worker: a job ran long`). */
const LONG_JOB_MS = 500;
/** How many of the latest job runs the stall watch remembers (a frozen window names the ones that overlap it). */
const RECENT_RUNS = 64;

interface JobRun {
  readonly type: string;
  readonly startedAt: number;
  /** Null while it runs. */
  endedAt: number | null;
}

const defaultBackoff = (attempt: number) => Math.min(3_600_000, 1000 * 2 ** attempt);

export class JobWorker {
  readonly id = `${hostname()}:${String(process.pid)}:${randomUUID().slice(0, 8)}`;
  private readonly options: JobWorkerOptions;
  private readonly abort = new AbortController();
  private readonly running = new Set<Promise<void>>();
  /** The type of each job in flight, by id: what a stall report names. */
  private readonly runningTypes = new Map<string, string>();
  /** The latest job runs, oldest first (a ring): a job that held the loop and has ended is still among them. */
  private readonly recentRuns: JobRun[] = [];
  private timer: NodeJS.Timeout | undefined;
  private stallWatch: NodeJS.Timeout | undefined;
  private polling: Promise<void> | undefined;
  private stopped = true;
  /** stop() was called: nothing more is claimed, by the loop or by a drain() already running. */
  private stopping = false;

  constructor(options: JobWorkerOptions) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.stopping = false;
    this.schedule(0);
    this.watchStalls();
  }

  /**
   * Reports a frozen event loop with the jobs that ran during it (2026-12-01: a job's synchronous scan froze the
   * engine 5–19 s every two minutes and the hub dropped the app's link; only the victims' long holds were logged). A
   * one-second tick that arrives more than STALL_REPORT_MS late names every job in flight (`runningJobs`) and every
   * job that started or ran between the two ticks, with how long it took (`jobsInWindow`): a job that holds the loop
   * synchronously has ended by the time the late tick runs (2026-12-01: a freeze a minute, all `runningJobs: []`).
   */
  private watchStalls(): void {
    const tickMs = this.options.stallTickMs ?? STALL_TICK_MS;
    const reportMs = this.options.stallReportMs ?? STALL_REPORT_MS;
    let last = performance.now();
    this.stallWatch = setInterval(() => {
      const now = performance.now();
      const late = now - last - tickMs;
      const since = last;
      last = now;
      if (late > reportMs)
        this.options.log.warn(
          {
            stalledMs: Math.round(late),
            runningJobs: [...this.runningTypes.values()],
            jobsInWindow: this.recentRuns
              .filter((run) => run.startedAt <= now && (run.endedAt === null || run.endedAt >= since))
              .map((run) => ({ type: run.type, ms: Math.round((run.endedAt ?? now) - run.startedAt) })),
          },
          'job worker: the event loop was frozen',
        );
    }, tickMs);
    this.stallWatch.unref();
  }

  /** Starts remembering a job run for the stall watch (the ring keeps the latest RECENT_RUNS). */
  private remember(type: string): JobRun {
    const run: JobRun = { type, startedAt: performance.now(), endedAt: null };
    this.recentRuns.push(run);
    if (this.recentRuns.length > RECENT_RUNS) this.recentRuns.shift();
    return run;
  }

  /** Its handler returned or threw: the end is noted, and a long run logged with its time. */
  private ended(run: JobRun, log: FastifyBaseLogger): void {
    run.endedAt = performance.now();
    const ms = Math.round(run.endedAt - run.startedAt);
    if (ms > LONG_JOB_MS) log.warn({ ms }, 'job worker: a job ran long');
  }

  /**
   * Stops claiming (a drain in progress claims nothing more), waits up to `graceMs` for the jobs in flight, then
   * aborts their signal and waits for them to settle. Bounded by `graceMs` plus however long an aborted handler takes
   * to give up, never by the length of the queue.
   */
  async stop(graceMs = 10_000): Promise<void> {
    this.stopped = true;
    this.stopping = true;
    clearTimeout(this.timer);
    clearInterval(this.stallWatch);
    const settled = () => Promise.allSettled([this.polling, ...this.running]);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, graceMs);
      timer.unref();
    });
    await Promise.race([settled(), timeout]);
    clearTimeout(timer);
    this.abort.abort();
    await settled();
  }

  /**
   * Claims and runs ready jobs until none is left (tests call it directly; the loop calls it on every tick). After
   * `stop()` it claims nothing more and only waits for the jobs it already runs.
   */
  async drain(): Promise<number> {
    let total = 0;
    while (!this.stopping) {
      const free = (this.options.concurrency ?? 4) - this.running.size;
      if (free <= 0) {
        await Promise.race(this.running);
        continue;
      }
      const claimed = await this.claim(free);
      total += claimed.length;
      for (const job of claimed) {
        this.runningTypes.set(job.id, job.type);
        const run = this.run(job).finally(() => {
          this.running.delete(run);
          this.runningTypes.delete(job.id);
        });
        this.running.add(run);
      }
      if (claimed.length === 0) break;
    }
    await Promise.allSettled([...this.running]);
    return total;
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.polling = this.drain()
        .then(() => undefined)
        .catch((error: unknown) => {
          this.options.log.error({ err: error }, 'job worker: poll failed');
        })
        .finally(() => {
          this.polling = undefined;
          this.schedule(this.options.pollMs ?? 1000);
        });
    }, delay);
  }

  /**
   * The claim: first a job whose worker vanished on its last attempt (it crashed or hung that process: a poison job)
   * fails instead of being taken again, so it cannot take worker after worker down forever; then the ready rows. The
   * visibility cutoff is computed here (timestamps are ISO text).
   *
   * Two statements, each its own (atomic) write, never one transaction around both: a transaction stays open across
   * the awaits between them, where other chains' work runs, and it held the writer 4–15 s whenever another job froze
   * the event loop (2026-12-01). Neither needs the other: a poison job failed first is simply not claimed.
   */
  private async claim(limit: number): Promise<ClaimedJob[]> {
    const cutoff = new Date(Date.now() - (this.options.visibilityMs ?? 300_000));
    const { db } = this.options;
    await sql`
      update jobs set status = 'failed', finished_at = now(), locked_at = null, locked_by = null,
        last_error = 'its worker stopped responding during the last attempt (visibility timeout)'
      where status = 'running' and locked_at < ${cutoff} and attempts >= max_attempts`.execute(db);
    const { rows } = await sql<ClaimedJob>`
      update jobs set status = 'running', locked_at = now(), locked_by = ${this.id}, attempts = attempts + 1
      where id in (
        select id from jobs
        where (status = 'pending' and run_at <= now())
           or (status = 'running' and locked_at < ${cutoff} and attempts < max_attempts)
        order by run_at, id
        limit ${limit}
      )
      returning id, type, payload, attempts, max_attempts, trace_parent`.execute(db);
    return rows;
  }

  private async run(job: ClaimedJob): Promise<void> {
    const { db, handlers, log } = this.options;
    const jobLog = log.child({
      jobId: job.id,
      jobType: job.type,
      attempt: job.attempts,
      traceparent: job.trace_parent,
    });
    const handler = handlers[job.type];
    const timing = this.remember(job.type);
    try {
      if (handler === undefined) throw new PermanentJobError(`no handler for job type '${job.type}'`);
      await handler(job.payload, {
        id: job.id,
        type: job.type,
        attempt: job.attempts,
        traceParent: job.trace_parent,
        log: jobLog,
        signal: this.abort.signal,
      });
      this.ended(timing, jobLog);
      await db
        .updateTable('jobs')
        .set({ status: 'done', finished_at: new Date(), locked_at: null, locked_by: null, last_error: null })
        .where('id', '=', job.id)
        .where('locked_by', '=', this.id)
        .execute();
    } catch (error) {
      if (timing.endedAt === null) this.ended(timing, jobLog);
      const message = error instanceof Error ? error.message : String(error);
      const final = error instanceof PermanentJobError || job.attempts >= job.max_attempts;
      jobLog.warn({ err: error, final }, 'job failed');
      const backoff = (this.options.backoffMs ?? defaultBackoff)(job.attempts);
      await db
        .updateTable('jobs')
        .set(
          final
            ? { status: 'failed', finished_at: new Date(), last_error: message, locked_at: null, locked_by: null }
            : {
                status: 'pending',
                run_at: new Date(Date.now() + backoff),
                last_error: message,
                locked_at: null,
                locked_by: null,
              },
        )
        .where('id', '=', job.id)
        .where('locked_by', '=', this.id)
        .execute();
    }
  }
}

interface ClaimedJob {
  readonly id: string;
  readonly type: string;
  readonly payload: unknown;
  readonly attempts: number;
  readonly max_attempts: number;
  readonly trace_parent: string | null;
}

/** Throw from a handler for a failure a retry cannot fix (bad payload): the job fails at once. */
export class PermanentJobError extends Error {}
