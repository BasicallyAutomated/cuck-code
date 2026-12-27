/**
 * Orphaned work after a crash (ledger A3.27). Every job may be owned by a lease with a heartbeat
 * (`JobSpec.owner`; the machines module's `machine_leases.heartbeat_at`, server/features/machines/leases.ts). When the
 * owner dies — its heartbeat goes stale or its lease ends — what happens depends on what the job is for:
 *   - `result` (a test run, a build): it keeps running and finishes; its output is in a stored log (the tool host's
 *     packages/tool-host/src/node/stored-log.ts), never only in a pipe to the owner, so whoever re-attaches reads it;
 *   - `owner` (a dev server, a watcher): it served only its owner, so after `graceMs` it is stopped through the
 *     machine's job control and its slot is freed. An owner that comes back within the grace keeps it.
 * The board lists every orphan and what happened to it (`list`, newest first). With a `store` (the machines module's
 * `machine_job_orphans`, server/features/machines/orphans.ts) every record is written as it changes and read back by
 * `restore()` when the fleet starts, so a hub restart between the owner's death and its re-attach forgets nothing.
 *
 * `rules.enabled: false` is the proof's negative control (the old behaviour: an orphan is never noticed, a dev
 * server keeps its slot forever).
 */
import type { MachineState } from './machine.ts';

export type OrphanOutcome = 'finishing' | 'finished' | 'stopping' | 'stopped' | 'stop-failed' | 'reattached';

export interface OrphanRecord {
  readonly jobId: string;
  readonly machineId: string;
  readonly label: string;
  readonly serves: 'result' | 'owner';
  readonly leaseId: string;
  readonly orphanedAt: Date;
  outcome: OrphanOutcome;
  outcomeAt: Date;
  /** When an owner-serving job is stopped (null for a result). */
  readonly graceEndsAt: Date | null;
  /** Where its output is stored, for whoever re-attaches. */
  readonly logRef: string | null;
  /** The lease that took it over (re-attached), or null. */
  reattachedBy: string | null;
}

/** Whether owners are alive: a lease is alive while it is open and its heartbeat is fresh. */
export interface LeaseLiveness {
  alive(leaseIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export interface OrphanRules {
  readonly enabled: boolean;
}

export const ORPHAN_RULES: OrphanRules = { enabled: true };

/** Where orphan records outlive the hub (each write is the record as it is now; `prune` keeps the newest). */
export interface OrphanStore {
  load(): Promise<readonly OrphanRecord[]>;
  save(record: OrphanRecord): Promise<void>;
  prune(keep: number): Promise<void>;
}
export const DEFAULT_ORPHAN_GRACE_MS = 60_000;
const KEEP = 50;

/** Heartbeats kept in memory (a lease of the fleet's own, or a test's owner): alive while beaten within `ttlMs`. */
export class HeartbeatBook implements LeaseLiveness {
  readonly #beats = new Map<string, number>();
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor(ttlMs: number, now: () => number = Date.now) {
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  beat(leaseId: string): void {
    this.#beats.set(leaseId, this.#now());
  }

  end(leaseId: string): void {
    this.#beats.delete(leaseId);
  }

  alive(leaseIds: readonly string[]): Promise<ReadonlySet<string>> {
    const cutoff = this.#now() - this.#ttlMs;
    return Promise.resolve(new Set(leaseIds.filter((id) => (this.#beats.get(id) ?? -Infinity) >= cutoff)));
  }
}

export interface OrphanWatchOptions {
  readonly liveness: LeaseLiveness;
  readonly now: () => Date;
  readonly graceMs?: number;
  readonly rules?: OrphanRules;
  readonly onChange?: () => void;
  /** Stops a job through its machine's control; true when it was stopped (./controls.ts). */
  readonly stop: (machine: MachineState, jobId: string) => Promise<boolean>;
  readonly event?: (machine: MachineState, record: OrphanRecord) => void;
  /** Records kept past a restart; absent: in memory only (a restart forgets them). */
  readonly store?: OrphanStore;
  /** A write to the store failed (the record stays in memory, and the next change writes it again). */
  readonly onStoreError?: (error: unknown) => void;
}

export class OrphanWatch {
  readonly #options: OrphanWatchOptions;
  readonly #graceMs: number;
  readonly #rules: OrphanRules;
  readonly #records = new Map<string, OrphanRecord>();
  /** A re-attached job's new owner. */
  readonly #owners = new Map<string, string>();
  #checking = false;
  /** Writes to the store, one after another (so the last state of a record is the one kept). */
  #writes: Promise<void> = Promise.resolve();

  constructor(options: OrphanWatchOptions) {
    this.#options = options;
    this.#graceMs = options.graceMs ?? DEFAULT_ORPHAN_GRACE_MS;
    this.#rules = options.rules ?? ORPHAN_RULES;
  }

  /** Reads the records the store kept (a restart): each is listed again, and a re-attached job keeps its new owner. */
  async restore(): Promise<number> {
    const store = this.#options.store;
    if (store === undefined) return 0;
    // A store that cannot answer (its module removed, the database away) keeps the fleet starting, in memory only.
    const records = await store.load().catch((error: unknown) => {
      this.#options.onStoreError?.(error);
      return [];
    });
    for (const record of records) {
      if (this.#records.has(record.jobId)) continue;
      this.#records.set(record.jobId, { ...record });
      if (record.reattachedBy !== null) this.#owners.set(record.jobId, record.reattachedBy);
    }
    this.#trim();
    if (records.length > 0) this.#options.onChange?.();
    return records.length;
  }

  /** Writes `record` as it is now (fire and forget, in order; a failure is reported and the record kept in memory). */
  #persist(record: OrphanRecord): void {
    const store = this.#options.store;
    if (store === undefined) return;
    const snapshot: OrphanRecord = { ...record };
    this.#writes = this.#writes
      .then(() => store.save(snapshot))
      .then(() => store.prune(KEEP))
      .catch((error: unknown) => {
        this.#options.onStoreError?.(error);
      });
  }

  /** Every write so far has reached the store (tests, and a clean close). */
  flushed(): Promise<void> {
    return this.#writes;
  }

  /** The lease that owns a running job now (a re-attach replaces the first owner). */
  ownerOf(jobId: string, first: string): string {
    return this.#owners.get(jobId) ?? first;
  }

  /** One pass over every owned job on every machine. */
  async check(machines: readonly MachineState[]): Promise<void> {
    if (!this.#rules.enabled || this.#checking) return;
    this.#checking = true;
    try {
      const owned = machines.flatMap((machine) =>
        machine.admission
          .snapshot()
          .running.flatMap((job) =>
            job.owner === undefined ? [] : [{ machine, job, leaseId: this.ownerOf(job.id, job.owner.leaseId) }],
          ),
      );
      if (owned.length === 0) return;
      const alive = await this.#options.liveness.alive([...new Set(owned.map((entry) => entry.leaseId))]);
      const now = this.#options.now();
      for (const { machine, job, leaseId } of owned) {
        const owner = job.owner;
        if (owner === undefined) continue;
        const record = this.#records.get(job.id);
        if (alive.has(leaseId)) {
          if (record !== undefined && (record.outcome === 'stopping' || record.outcome === 'finishing')) {
            this.#settle(machine, record, 'reattached', now);
          }
          continue;
        }
        if (record === undefined || record.outcome === 'reattached') {
          const fresh: OrphanRecord = {
            jobId: job.id,
            machineId: machine.id,
            label: job.label,
            serves: owner.serves,
            leaseId,
            orphanedAt: now,
            outcome: owner.serves === 'result' ? 'finishing' : 'stopping',
            outcomeAt: now,
            graceEndsAt: owner.serves === 'owner' ? new Date(now.getTime() + this.#graceMs) : null,
            logRef: owner.logRef ?? null,
            reattachedBy: null,
          };
          this.#records.set(job.id, fresh);
          this.#trim();
          this.#persist(fresh);
          this.#options.event?.(machine, fresh);
          this.#options.onChange?.();
          continue;
        }
        if (record.outcome === 'stopping' && record.graceEndsAt !== null && now >= record.graceEndsAt) {
          const stopped = await this.#options.stop(machine, job.id).catch(() => false);
          this.#settle(machine, record, stopped ? 'stopped' : 'stop-failed', now);
        }
      }
    } finally {
      this.#checking = false;
    }
  }

  /** A job ended on its own: a result that was finishing has finished (its output is in its stored log). */
  ended(jobId: string): void {
    const record = this.#records.get(jobId);
    if (record?.outcome !== 'finishing') return;
    record.outcome = 'finished';
    record.outcomeAt = this.#options.now();
    this.#persist(record);
    this.#options.onChange?.();
  }

  /** A new owner takes an orphan over (a session re-attached): it is no longer stopped or watched for its old owner. */
  reattach(jobId: string, leaseId: string): OrphanRecord | null {
    const record = this.#records.get(jobId);
    this.#owners.set(jobId, leaseId);
    if (record === undefined) return null;
    record.reattachedBy = leaseId;
    if (record.outcome === 'finishing' || record.outcome === 'stopping') {
      record.outcome = 'reattached';
      record.outcomeAt = this.#options.now();
    }
    this.#persist(record);
    this.#options.onChange?.();
    return record;
  }

  forget(jobId: string): void {
    this.#owners.delete(jobId);
  }

  record(jobId: string): OrphanRecord | null {
    return this.#records.get(jobId) ?? null;
  }

  /** Newest first. */
  list(): readonly OrphanRecord[] {
    return [...this.#records.values()].sort((a, b) => b.orphanedAt.getTime() - a.orphanedAt.getTime());
  }

  #settle(machine: MachineState, record: OrphanRecord, outcome: OrphanOutcome, now: Date): void {
    record.outcome = outcome;
    record.outcomeAt = now;
    this.#persist(record);
    this.#options.event?.(machine, record);
    this.#options.onChange?.();
  }

  #trim(): void {
    const all = this.list();
    for (const record of all.slice(KEEP)) this.#records.delete(record.jobId);
  }
}

/**
 * Alive when either says so (the fleet's own heartbeats, and the machine leases). A source that cannot answer (its
 * database is down) counts every owner as alive: nothing is stopped on a guess.
 */
export function anyAlive(first: LeaseLiveness, second: LeaseLiveness | null): LeaseLiveness {
  if (second === null) return first;
  const ask = (source: LeaseLiveness, leaseIds: readonly string[]): Promise<ReadonlySet<string>> =>
    source.alive(leaseIds).catch(() => new Set(leaseIds));
  return {
    async alive(leaseIds) {
      const [a, b] = await Promise.all([ask(first, leaseIds), ask(second, leaseIds)]);
      return new Set([...a, ...b]);
    },
  };
}
