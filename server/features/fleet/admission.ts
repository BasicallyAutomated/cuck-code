/**
 * Admission, then a queue (DESIGN.md § Resource reservations). One queue per machine. A job is placed only when BOTH
 * hold at the moment it is committed:
 *  - the reservation has room: the sum of running requests plus this one never exceeds it (memory, cores, jobs);
 *  - the machine is not under memory pressure right now, from whatever else it is doing (PSI, or free memory below a
 *    safety margin).
 * Otherwise it waits in a visible queue with its position and the reason (`describeWait`: "hub: 14 GiB of 16 GiB
 * reserved.").
 *
 * Concurrency is the whole difficulty: the pressure reading is asynchronous, and a check made before an `await`
 * is stale after it. So every admission runs through ONE serialized pump: it reads pressure, then re-checks and
 * commits with no `await` between the check and the commit. `server/features/fleet/admission.test.ts` starts many
 * admissions at once against a slow, jittery probe and asserts the reservation is never exceeded — and that a pump
 * without the serialization (its mutant) does exceed it.
 */
import { defaultSlots, NO_SLOTS, type SlotPolicy } from './slots.ts';
import {
  AdmissionRefused,
  DEFAULT_PRESSURE_POLICY,
  neverFitsIn,
  pressureOf,
  PRIORITY_ORDER,
  roomIn,
  SLOT_CLASS,
  type AdmissionOptions,
  type AdmissionSnapshot,
  type JobSpec,
  type Priority,
  type PressurePolicy,
  type PressureReading,
  type Reservation,
  type ResourceRequest,
  type RunningJob,
  type WaitReason,
  type Waiter,
} from './admission-types.ts';

export {
  AdmissionRefused,
  DEFAULT_PRESSURE_POLICY,
  describeWait,
  formatGiB,
  PRIORITY_ORDER,
} from './admission-types.ts';
export type {
  AdmissionOptions,
  AdmissionSnapshot,
  Containment,
  JobOwner,
  JobSpec,
  PressurePolicy,
  PressureReading,
  Priority,
  QueuedJob,
  Reservation,
  ResourceRequest,
  RunningJob,
  WaitReason,
} from './admission-types.ts';

export class Admission {
  readonly machineId: string;
  readonly label: string;
  #reservation: Reservation | null;
  #paused = false;
  readonly #probe: () => Promise<PressureReading>;
  readonly #policy: PressurePolicy;
  readonly #retryMs: number;
  readonly #now: () => Date;
  readonly #onChange: () => void;
  /** The largest reservation a schedule may give (a job that fits it waits for that window instead of a refusal). */
  #ceiling: Reservation | null;
  /** Held by the pressure ladder (./ladder.ts): nothing starts until the machine has been calm for a while. */
  #held: { readonly someAvg10: number } | null = null;
  /** A3.28: the kept slot (unblocking work only) and the interactive reserve (./slots.ts). */
  #slots: SlotPolicy | 'default' = NO_SLOTS;
  readonly #running = new Map<string, RunningJob>();
  readonly #queue: Waiter[] = [];
  #seq = 0;
  #pumping: Promise<void> = Promise.resolve();
  #retry: ReturnType<typeof setTimeout> | null = null;

  constructor(options: AdmissionOptions) {
    this.machineId = options.machineId;
    this.label = options.label;
    this.#reservation = options.reservation;
    this.#ceiling = options.reservation;
    this.#probe = options.probe;
    this.#policy = options.policy ?? DEFAULT_PRESSURE_POLICY;
    this.#retryMs = options.pressureRetryMs ?? 2000;
    this.#now = options.now ?? (() => new Date());
    this.#onChange = options.onChange ?? (() => undefined);
  }

  /** Resolves once the job is running here; rejects at once if it can never fit, or when cancelled. */
  admit(job: JobSpec): Promise<RunningJob> {
    if (this.#running.has(job.id) || this.#queue.some((waiter) => waiter.job.id === job.id)) {
      return Promise.reject(new AdmissionRefused(`Job ${job.id} is already here.`));
    }
    const never = this.neverFits(job.request, job.priority);
    if (never !== null) return Promise.reject(new AdmissionRefused(never));
    const promise = new Promise<RunningJob>((resolve, reject) => {
      this.#queue.push({ job, since: this.#now(), seq: (this.#seq += 1), reason: { kind: 'turn' }, resolve, reject });
      this.#queue.sort((a, b) => PRIORITY_ORDER[a.job.priority] - PRIORITY_ORDER[b.job.priority] || a.seq - b.seq);
    });
    this.pump();
    return promise;
  }

  /**
   * A job that is ALREADY running (a runner reconnected with sandboxes up): counted at once, never queued, even past
   * the reservation — it is real, and refusing to count it would let more in on top of it.
   */
  adopt(job: JobSpec): RunningJob {
    return this.#running.get(job.id) ?? this.place(job);
  }

  /** A running job ended: its request is free again. */
  release(jobId: string): boolean {
    const had = this.#running.delete(jobId);
    if (had) {
      this.#onChange();
      this.pump();
    }
    return had;
  }

  /** A queued job is withdrawn. */
  cancel(jobId: string, reason = 'Cancelled.'): boolean {
    const index = this.#queue.findIndex((waiter) => waiter.job.id === jobId);
    if (index < 0) return false;
    const [waiter] = this.#queue.splice(index, 1);
    waiter?.reject(new AdmissionRefused(reason));
    this.#onChange();
    return true;
  }

  /**
   * The reservation in force now. `ceiling` (default: the same) is the largest one a schedule may give this machine:
   * a queued job that fits the ceiling keeps waiting for that window, one that fits nothing is refused. Running jobs
   * are never touched by a change: a job admitted under a larger budget keeps running.
   */
  setReservation(reservation: Reservation | null, ceiling: Reservation | null = reservation): void {
    this.#reservation = reservation;
    this.#ceiling = reservation === null ? null : ceiling;
    // A job that can never fit the new reservation is refused, not left waiting forever.
    for (const waiter of [...this.#queue]) {
      const never = this.neverFits(waiter.job.request, waiter.job.priority);
      if (never !== null) this.cancel(waiter.job.id, never);
    }
    this.#onChange();
    this.pump();
  }

  /** The kept slot and interactive reserve (A3.28); a queued job that now fits nothing is refused, like a reservation. */
  setSlots(slots: SlotPolicy | 'default'): void {
    this.#slots = slots;
    for (const waiter of [...this.#queue]) {
      const never = this.neverFits(waiter.job.request, waiter.job.priority);
      if (never !== null) this.cancel(waiter.job.id, never);
    }
    this.#onChange();
    this.pump();
  }

  /** The holds in force: the ones set, or (`default`) the defaults for the reservation in force. */
  slots(): SlotPolicy {
    if (this.#slots !== 'default') return this.#slots;
    return defaultSlots(this.#reservation?.maxJobs ?? 0);
  }

  /** Whether the holds were set by hand (false: the defaults follow the reservation). */
  slotsSet(): boolean {
    return this.#slots !== 'default';
  }

  isPaused(): boolean {
    return this.#paused;
  }

  /** The pressure ladder holds (or lets go of) admissions here; a manual pause is separate (`setPaused`). */
  setHeld(held: { readonly someAvg10: number } | null): void {
    this.#held = held;
    this.#onChange();
    if (held === null) this.pump();
  }

  isHeld(): boolean {
    return this.#held !== null;
  }

  /** Why a job could not start here right now without reading pressure (paused, held, its turn, room), or null. */
  blockedNow(request: ResourceRequest, priority: Priority = 'interactive'): WaitReason | null {
    if (this.#paused) return { kind: 'paused' };
    if (this.#held !== null) return { kind: 'pressure', someAvg10: this.#held.someAvg10 };
    // Its own queue goes first, except for work that ranks above all of it (an unblocking job is never behind a test).
    if (this.#queue.some((waiter) => PRIORITY_ORDER[waiter.job.priority] <= PRIORITY_ORDER[priority]))
      return { kind: 'turn' };
    return this.roomFor(request, priority);
  }

  /**
   * The multi-machine scheduler's commit (./scheduler.ts): with a pressure reading it has just taken, places `job`
   * here or says why not. Synchronous, so nothing can change between the check and the commit.
   */
  tryPlace(job: JobSpec, reading: PressureReading): RunningJob | WaitReason {
    if (this.#running.has(job.id)) return this.#running.get(job.id) as RunningJob;
    const blocked = this.blockedNow(job.request, job.priority) ?? this.pressureReason(reading);
    return blocked ?? this.place(job);
  }

  /** Whether this machine could ever take `request` (under its largest scheduled reservation). */
  canEverFit(request: ResourceRequest, priority: Priority = 'unblocking'): boolean {
    return this.neverFits(request, priority) === null;
  }

  setPaused(paused: boolean): void {
    this.#paused = paused;
    this.#onChange();
    this.pump();
  }

  snapshot(): AdmissionSnapshot {
    const reserved = this.reservedNow();
    return {
      machineId: this.machineId,
      reservation: this.#reservation,
      paused: this.#paused,
      reserved,
      running: [...this.#running.values()],
      queue: this.#queue.map((waiter, index) => ({
        ...waiter.job,
        position: index + 1,
        reason: waiter.reason,
        ahead: index,
        since: waiter.since,
      })),
    };
  }

  /** Runs one pump after any in flight (the serialization the race test proves). */
  pump(): void {
    this.#pumping = this.#pumping.then(() => this.pumpOnce()).catch(() => undefined);
  }

  /** Settles when every pump started so far has run. */
  async idle(): Promise<void> {
    await this.#pumping;
  }

  close(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    for (const waiter of this.#queue.splice(0)) waiter.reject(new AdmissionRefused('The machine went away.'));
  }

  // ── the pump ─────────────────────────────────────────────────────────────────────────────────────────────

  protected async pumpOnce(): Promise<void> {
    while (this.#queue.length > 0) {
      const head = this.#queue[0];
      if (head === undefined) return;
      if (this.#paused) {
        this.setReasons({ kind: 'paused' });
        return;
      }
      if (this.#held !== null) {
        this.setReasons({ kind: 'pressure', someAvg10: this.#held.someAvg10 });
        return;
      }
      const room = this.roomFor(head.job.request, head.job.priority);
      if (room !== null) {
        this.setReasons(room);
        return;
      }
      let reading: PressureReading;
      try {
        reading = await this.#probe();
      } catch {
        this.setReasons({ kind: 'unreadable' });
        this.scheduleRetry();
        return;
      }
      const pressure = this.pressureReason(reading);
      if (pressure !== null) {
        this.setReasons(pressure);
        this.scheduleRetry();
        return;
      }
      // No await between this re-check and the commit.
      // (The queue may have changed during the await: a cancel, a pause, a release.)
      if (
        this.#queue.indexOf(head) !== 0 ||
        this.isPaused() ||
        this.isHeld() ||
        this.roomFor(head.job.request, head.job.priority) !== null
      )
        continue;
      this.commit(head);
    }
  }

  /** Moves a waiter from the queue into the running set. */
  private commit(waiter: Waiter): void {
    const index = this.#queue.indexOf(waiter);
    if (index >= 0) this.#queue.splice(index, 1);
    waiter.resolve(this.place(waiter.job));
  }

  /** The one place a request becomes reserved. */
  protected place(job: JobSpec): RunningJob {
    const running: RunningJob = { ...job, admittedAt: this.#now() };
    this.#running.set(job.id, running);
    this.#onChange();
    return running;
  }

  protected readPressure(): Promise<PressureReading> {
    return this.#probe();
  }

  // ── rules ────────────────────────────────────────────────────────────────────────────────────────────────

  reservedNow(): { readonly memoryBytes: number; readonly cores: number; readonly jobs: number } {
    let memoryBytes = 0;
    let cores = 0;
    for (const job of this.#running.values()) {
      memoryBytes += job.request.memoryBytes;
      cores += job.request.cores;
    }
    return { memoryBytes, cores, jobs: this.#running.size };
  }

  /** Null when the request fits now; else why it waits. */
  roomFor(request: ResourceRequest, priority: Priority = 'interactive'): WaitReason | null {
    return roomIn(this.#reservation, this.reservedNow(), request, priority, this.slots(), this.reservedFor(priority));
  }

  /** What running jobs of `priority`'s slot class and below hold (the holds limit only those). */
  reservedFor(priority: Priority): { readonly memoryBytes: number; readonly cores: number; readonly jobs: number } {
    let memoryBytes = 0;
    let cores = 0;
    let jobs = 0;
    for (const job of this.#running.values()) {
      if (SLOT_CLASS[job.priority] < SLOT_CLASS[priority]) continue;
      memoryBytes += job.request.memoryBytes;
      cores += job.request.cores;
      jobs += 1;
    }
    return { memoryBytes, cores, jobs };
  }

  pressureReason(reading: PressureReading): WaitReason | null {
    return pressureOf(reading, this.#policy);
  }

  private neverFits(request: ResourceRequest, priority: Priority): string | null {
    return neverFitsIn(this.#ceiling, request, this.label, priority, this.slots());
  }

  private setReasons(reason: WaitReason): void {
    let changed = false;
    for (const waiter of this.#queue) {
      if (JSON.stringify(waiter.reason) !== JSON.stringify(reason)) {
        waiter.reason = reason;
        changed = true;
      }
    }
    if (changed) this.#onChange();
  }

  private scheduleRetry(): void {
    if (this.#retry !== null) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.pump();
    }, this.#retryMs);
  }
}
