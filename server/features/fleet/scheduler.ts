/**
 * The multi-machine scheduler (DESIGN.md § Resource reservations › Admission, then a queue; ledger A3.10): a job
 * that does not name a machine is placed on ANY machine that passes both checks at the moment it is committed —
 * its reservation has room, and it is not under memory pressure. If none passes, the job waits in ONE visible queue
 * with the best machine's reason ("vega: 14 GiB of 16 GiB reserved") and moves to whichever machine frees first.
 *
 * Each machine keeps its own admission (./admission.ts) and the scheduler commits through it (`tryPlace`), so a job
 * a machine's own queue admits and a job the scheduler places share one reserved total. The pump is serialized like
 * admission's, and the commit re-checks after the pressure read with no `await` in between:
 * tests/unit/fleet/scheduler.test.ts races many placements over three machines and checks no reservation is ever
 * exceeded, and that the unsafe pump (its mutant) does exceed one.
 *
 * Preference: a machine the job pins; else, among machines with a reservation, the one with the most reserved
 * memory left; GPU jobs only on machines that report a GPU. A job no machine could ever take is refused at once.
 */
import {
  AdmissionRefused,
  PRIORITY_ORDER,
  type Admission,
  type JobSpec,
  type PressureReading,
  type RunningJob,
  type WaitReason,
} from './admission.ts';
import type { Mode } from '../../../packages/agent-runtime/src/types.ts';
import type { PlacementNeeds } from './capability.ts';
import type { PlacementGate } from './policy-service.ts';

/** A machine as the scheduler sees it. */
export interface SchedulableMachine {
  readonly id: string;
  readonly label: string;
  readonly online: boolean;
  readonly gpu: boolean;
  readonly admission: Admission;
  readPressure(): Promise<PressureReading>;
}

export interface PlacementJob extends JobSpec {
  /** Only on this machine (null: the scheduler's choice). */
  readonly machineId: string | null;
  /**
   * A3.26: why it must run on `machineId`. A pin with a stated reason never moves; a pin with none is a preference,
   * and after the scheduler's spill wait it may go to any fit machine (one that passes its needs, its gate and room).
   */
  readonly pinReason?: string | null;
  readonly gpu: boolean;
  /** A3.17: what the task needs of the machine (an OS, an architecture, a GPU); checked against what it reported. */
  readonly needs?: PlacementNeeds;
  /**
   * A3.30: the rules version the job was admitted under (./rules-version.ts), and what it says about the pin: how long
   * an unstated pin waits before it spills, or null when that version keeps every pin. Absent: the scheduler's own.
   */
  readonly rulesVersion?: number;
  readonly spillAfterMs?: number | null;
  /**
   * A3.30: what a job waiting for room keeps its place on. `queue` (the default, rules 1 and 2): every job behind it
   * waits too. `machines` (rules 3): only the machines it could use; a job behind it may take a machine it cannot.
   */
  readonly holdsLine?: 'queue' | 'machines';
  /** Under `machines`: how long the job waits before it keeps its place there at all (until then, others may pass). */
  readonly keepLineAfterMs?: number;
}

export interface Placed {
  readonly machineId: string;
  readonly job: RunningJob;
  /** A3.15: the mode ceiling the machine's tags force on the job (`ask` on a production machine), or null. */
  readonly modeCeiling: Mode | null;
}

export interface QueuedPlacement {
  readonly job: PlacementJob;
  readonly position: number;
  /** The machine it is closest to, and why it waits there. */
  readonly machineId: string | null;
  readonly reason: WaitReason;
  readonly since: Date;
  /** A3.26: an unstated pin that spilled (any fit machine may take it now). */
  readonly spilled: boolean;
}

/** One job in the scheduler's queue (exported for the race test's mutant). */
export interface SchedulerWaiter {
  readonly job: PlacementJob;
  readonly since: Date;
  readonly seq: number;
  machineId: string | null;
  reason: WaitReason;
  /** A3.26: an unstated pin that waited past the spill time: any fit machine may take it now. */
  spilled: boolean;
  readonly resolve: (placed: Placed) => void;
  readonly reject: (error: Error) => void;
}

/** What the scheduler tells the board (./core.ts records it as a machine event). */
export interface SchedulerEvent {
  readonly kind: 'spilled';
  readonly jobId: string;
  readonly label: string;
  readonly from: string;
}

/** How long an unstated pin waits for its machine before any fit machine may take it (rq's RQ_SPILL_AFTER). */
export const DEFAULT_SPILL_AFTER_MS = 180_000;

export interface SchedulerOptions {
  readonly machines: () => readonly SchedulableMachine[];
  readonly now?: () => Date;
  readonly retryMs?: number;
  readonly onChange?: () => void;
  /** A3.15-A3.17: tags, needs, change windows and idle-only machines (./policy-service.ts). None: no policy. */
  readonly gate?: PlacementGate;
  /** A3.26: how long an unstated pin waits before it spills (default 3 minutes). */
  readonly spillAfterMs?: number;
  readonly onEvent?: (event: SchedulerEvent) => void;
}

export class FleetScheduler {
  readonly #machines: () => readonly SchedulableMachine[];
  readonly #now: () => Date;
  readonly #retryMs: number;
  readonly #onChange: () => void;
  readonly #gate: PlacementGate | null;
  readonly #spillAfterMs: number;
  readonly #onEvent: (event: SchedulerEvent) => void;
  readonly #queue: SchedulerWaiter[] = [];
  #seq = 0;
  #pumping: Promise<void> = Promise.resolve();
  #retry: ReturnType<typeof setTimeout> | null = null;

  constructor(options: SchedulerOptions) {
    this.#machines = options.machines;
    this.#now = options.now ?? (() => new Date());
    this.#retryMs = options.retryMs ?? 2000;
    this.#onChange = options.onChange ?? (() => undefined);
    this.#gate = options.gate ?? null;
    this.#spillAfterMs = options.spillAfterMs ?? DEFAULT_SPILL_AFTER_MS;
    this.#onEvent = options.onEvent ?? (() => undefined);
  }

  place(job: PlacementJob): Promise<Placed> {
    if (this.#queue.some((waiter) => waiter.job.id === job.id))
      return Promise.reject(new AdmissionRefused(`Job ${job.id} is already waiting.`));
    const refusal = job.machineId === null ? null : (this.#gate?.refusal(job.machineId) ?? null);
    if (refusal !== null) return Promise.reject(new AdmissionRefused(refusal));
    if (this.eligible(job, false).length === 0) {
      return Promise.reject(new AdmissionRefused(this.neverReason(job)));
    }
    const promise = new Promise<Placed>((resolve, reject) => {
      this.#queue.push({
        job,
        since: this.#now(),
        seq: (this.#seq += 1),
        machineId: job.machineId,
        reason: { kind: 'turn' },
        spilled: false,
        resolve,
        reject,
      });
      this.#queue.sort((a, b) => PRIORITY_ORDER[a.job.priority] - PRIORITY_ORDER[b.job.priority] || a.seq - b.seq);
    });
    this.pump();
    return promise;
  }

  cancel(jobId: string, reason = 'Cancelled.'): boolean {
    const index = this.#queue.findIndex((waiter) => waiter.job.id === jobId);
    if (index < 0) return false;
    const [waiter] = this.#queue.splice(index, 1);
    waiter?.reject(new AdmissionRefused(reason));
    this.#onChange();
    return true;
  }

  queue(): readonly QueuedPlacement[] {
    return this.#queue.map((waiter, index) => ({
      job: waiter.job,
      position: index + 1,
      machineId: waiter.machineId,
      reason: waiter.reason,
      since: waiter.since,
      spilled: waiter.spilled,
    }));
  }

  /** When an unstated pin spills (null for a job that names no machine, states its pin, or already spilled). */
  spillAt(job: PlacementJob, since: Date, spilled: boolean): Date | null {
    if (spilled || job.machineId === null || (job.pinReason ?? null) !== null) return null;
    // A3.30: the job's own version decides, so a rule change never moves a job admitted before it.
    const after = job.spillAfterMs === undefined ? this.#spillAfterMs : job.spillAfterMs;
    return after === null ? null : new Date(since.getTime() + after);
  }

  /** Something changed on some machine (a release, a new machine, a reservation): try again. */
  pump(): void {
    this.#pumping = this.#pumping.then(() => this.pumpOnce()).catch(() => undefined);
  }

  async idle(): Promise<void> {
    await this.#pumping;
  }

  close(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    for (const waiter of this.#queue.splice(0)) waiter.reject(new AdmissionRefused('The scheduler stopped.'));
  }

  /**
   * Online machines that could ever take the job (pin, GPU, the largest reservation), best first. A spilled job may go
   * anywhere fit, its own machine first.
   */
  eligible(job: PlacementJob, onlineOnly = true, spilled = false): readonly SchedulableMachine[] {
    return (
      this.#machines()
        .filter(
          (machine) =>
            (job.machineId === null || machine.id === job.machineId || spilled) && (!onlineOnly || machine.online),
        )
        .filter((machine) => !job.gpu || machine.gpu)
        // The scheduler's own choice goes only to machines someone opted in; a machine without a reservation is
        // monitored only and takes work only when a job names it.
        .filter((machine) => machine.id === job.machineId || machine.admission.snapshot().reservation !== null)
        .filter((machine) => machine.admission.canEverFit(job.request, job.priority))
        .map((machine) => ({ machine, left: machine.id === job.machineId ? Infinity : headroom(machine) }))
        .sort((a, b) => b.left - a.left || a.machine.id.localeCompare(b.machine.id))
        .map((entry) => entry.machine)
    );
  }

  protected async pumpOnce(): Promise<void> {
    // A job the POLICY holds (a GPU nobody reports, a kiosk, a person at their desk) is stepped over, so it never keeps
    // the jobs behind it from machines that could take them; a job held for room keeps its place in line.
    // A3.30: a job held for room under rules 3 keeps its place only on the machines it could use (`kept`): the jobs
    // behind it may take the others, so a machine never sits idle behind a job that cannot go there.
    let held = 0;
    const kept = new Set<string>();
    this.spillDue();
    for (;;) {
      const head = this.#queue[held];
      if (head === undefined) break;
      if (await this.tryEach(head, held, kept)) continue;
      if (!this.policyHolds(head)) {
        if (head.job.holdsLine !== 'machines') {
          this.scheduleRetry();
          return;
        }
        const keepsAt = head.since.getTime() + (head.job.keepLineAfterMs ?? 0);
        if (this.#now().getTime() >= keepsAt)
          for (const machine of this.eligible(head.job, true, head.spilled))
            if ((this.#gate?.verdict(machine.id, head.job) ?? null) === null) kept.add(machine.id);
      }
      held += 1;
    }
    if (held > 0) this.scheduleRetry();
  }

  /**
   * A3.26: an unstated pin that has waited past the spill time, while some OTHER online machine could take it (its
   * needs, its gate and its room), may now go there. A job whose needs only its own machine meets never moves: no other
   * machine passes the gate.
   */
  private spillDue(): void {
    const nowMs = this.#now().getTime();
    for (const waiter of this.#queue) {
      const at = this.spillAt(waiter.job, waiter.since, waiter.spilled);
      if (at === null || at.getTime() > nowMs || waiter.job.machineId === null) continue;
      const from = waiter.job.machineId;
      const elsewhere = this.eligible(waiter.job, true, true).some(
        (machine) =>
          machine.id !== from &&
          (this.#gate?.verdict(machine.id, waiter.job) ?? null) === null &&
          machine.admission.roomFor(waiter.job.request, waiter.job.priority) === null,
      );
      if (!elsewhere) continue;
      waiter.spilled = true;
      this.#onEvent({ kind: 'spilled', jobId: waiter.job.id, label: waiter.job.label, from });
      this.#onChange();
    }
  }

  /** True when every machine that could take the job is barred by the policy (not by room or pressure). */
  private policyHolds(waiter: SchedulerWaiter): boolean {
    if (this.#gate === null) return false;
    const gate = this.#gate;
    const candidates = this.eligible(waiter.job, true, waiter.spilled);
    return candidates.length > 0 && candidates.every((machine) => gate.verdict(machine.id, waiter.job) !== null);
  }

  /** Tries the job at `index` on each eligible machine in order; true when it was placed (or removed). */
  protected async tryEach(head: SchedulerWaiter, index = 0, kept: ReadonlySet<string> = NONE): Promise<boolean> {
    let best: Closest | null = null;
    for (const machine of this.eligible(head.job, true, head.spilled)) {
      if (kept.has(machine.id)) {
        // A job ahead waits for this machine's room: its turn first.
        best = closer(best, { machineId: machine.id, reason: { kind: 'turn' } });
        continue;
      }
      const barred = this.#gate?.verdict(machine.id, head.job) ?? null;
      if (barred !== null) {
        // What the person can fix beats what only hardware can: a missing GPU is the last thing worth showing.
        best = closer(best, { machineId: machine.id, reason: barred });
        continue;
      }
      const blocked = machine.admission.blockedNow(head.job.request, head.job.priority);
      if (blocked !== null) {
        best = closer(best, { machineId: machine.id, reason: blocked });
        continue;
      }
      let reading: PressureReading;
      try {
        reading = await machine.readPressure();
      } catch {
        best = closer(best, { machineId: machine.id, reason: { kind: 'unreadable' } });
        continue;
      }
      // No await between this re-check and the commit: the queue may have changed while the reading was taken.
      if (this.#queue[index] !== head) return true;
      const result = machine.admission.tryPlace(head.job, reading);
      if ('admittedAt' in result) {
        this.commit(head, machine.id, result);
        return true;
      }
      best = closer(best, { machineId: machine.id, reason: result });
    }
    this.setReason(head, best?.machineId ?? null, best?.reason ?? { kind: 'unreadable' });
    return false;
  }

  protected commit(waiter: SchedulerWaiter, machineId: string, job: RunningJob): void {
    const index = this.#queue.indexOf(waiter);
    if (index >= 0) this.#queue.splice(index, 1);
    waiter.resolve({ machineId, job, modeCeiling: this.#gate?.modeCeiling(machineId) ?? null });
    this.#onChange();
  }

  private setReason(waiter: SchedulerWaiter, machineId: string | null, reason: WaitReason): void {
    if (waiter.machineId === machineId && JSON.stringify(waiter.reason) === JSON.stringify(reason)) return;
    waiter.machineId = machineId;
    waiter.reason = reason;
    this.#onChange();
  }

  private neverReason(job: PlacementJob): string {
    if (job.machineId !== null && !this.#machines().some((m) => m.id === job.machineId))
      return `No machine ${job.machineId}.`;
    if (job.gpu && !this.#machines().some((m) => m.gpu)) return 'No machine reports a GPU.';
    return 'No machine’s reservation could ever fit this request.';
  }

  /** The queue itself, in order (for subclasses: the race test's mutant). */
  protected waiters(): readonly SchedulerWaiter[] {
    return [...this.#queue];
  }

  protected scheduleRetry(): void {
    if (this.#retry !== null) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      this.pump();
    }, this.#retryMs);
  }
}

const NONE: ReadonlySet<string> = new Set();

interface Closest {
  readonly machineId: string;
  readonly reason: WaitReason;
}

/** The first reason wins, except that what only hardware can fix (`needs`) gives way to anything a person can. */
function closer(best: Closest | null, candidate: Closest): Closest {
  return best === null || (best.reason.kind === 'needs' && candidate.reason.kind !== 'needs') ? candidate : best;
}

/** Reserved memory left on a machine (Infinity when it has no reservation: only a job that names it gets here). */
function headroom(machine: SchedulableMachine): number {
  const snapshot = machine.admission.snapshot();
  if (snapshot.reservation === null) return Number.POSITIVE_INFINITY;
  return snapshot.reservation.memoryBytes - snapshot.reserved.memoryBytes;
}
