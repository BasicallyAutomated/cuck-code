/**
 * The admission's shapes (./admission.ts): requests, reservations, pressure, jobs, wait reasons, and the English
 * sentence for a wait (logs and tests; the board words the structured reason through its copy).
 */
import type { FleetContainment } from '../../../src/api/contract/index.ts';
import { clampSlots, NO_SLOTS, heldFrom, usableFor, type SlotPolicy } from './slots.ts';

/** `unblocking` (A3.28): work that fixes the build's own tooling or a gate; it goes ahead of everything. */
export type Priority = 'unblocking' | 'interactive' | 'unattended' | 'background';
/** The slot classes (./slots.ts): unblocking work, interactive checks, and the rest (unattended and background). */
export const SLOT_CLASS: Readonly<Record<Priority, number>> = {
  unblocking: 0,
  interactive: 1,
  unattended: 2,
  background: 2,
};

export const PRIORITY_ORDER: Readonly<Record<Priority, number>> = {
  unblocking: 0,
  interactive: 1,
  unattended: 2,
  background: 3,
};

export interface ResourceRequest {
  readonly memoryBytes: number;
  readonly cores: number;
}

/** What the app may use on a machine. Null: off (monitored only, no cap; pressure still applies). */
export interface Reservation {
  readonly memoryBytes: number;
  readonly cores: number;
  readonly maxJobs: number;
}

export interface PressureReading {
  /** `some` memory pressure avg10, percent (Linux PSI); null when the machine has no PSI. */
  readonly someAvg10: number | null;
  readonly fullAvg10: number | null;
  readonly availableBytes: number;
  readonly totalBytes: number;
}

export interface PressurePolicy {
  /** Under pressure at or above this `some` avg10. */
  readonly maxSomeAvg10: number;
  /** Or when free memory is below this. */
  readonly minAvailableBytes: number;
}

export const DEFAULT_PRESSURE_POLICY: PressurePolicy = { maxSomeAvg10: 20, minAvailableBytes: 2 * 1024 ** 3 };

/** How a job is held to its request: the contract's `FleetContainment` (sandbox, direct, or full = monitor only). */
export type Containment = FleetContainment;

export interface JobSpec {
  readonly id: string;
  /** What the board shows ("sandbox for <project>"). */
  readonly label: string;
  readonly request: ResourceRequest;
  readonly priority: Priority;
  readonly projectId: string | null;
  /** The agent session it runs for (the board links to it). */
  readonly sessionId?: string | null;
  /** Default `sandbox`. A `full` job (an SSH shell) counts against the reservation and is never capped. */
  readonly containment?: Containment;
  /** The command it runs, for learned requests: its peak is recorded under (projectId, command) when it ends. */
  readonly command?: string | null;
  /** A3.27: the lease that owns it (with a heartbeat), and what it does when that owner dies. */
  readonly owner?: JobOwner;
}

/**
 * Who owns a job (A3.27). `result`: it produces something (a test run, a build) and keeps running when its owner
 * dies, its output in a stored log for whoever re-attaches. `owner`: it only served its owner (a dev server, a
 * watcher) and is stopped after a grace period.
 */
export interface JobOwner {
  readonly leaseId: string;
  readonly serves: 'result' | 'owner';
  /** Where its output is stored (a tool host's stored log), so a result outlives the owner's pipe. */
  readonly logRef?: string | null;
}

export interface RunningJob extends JobSpec {
  readonly admittedAt: Date;
}

/** Why a job waits: structured, so the card renders it in the reader's language (src/copy/en/fleet.ts). */
export type WaitReason =
  | { readonly kind: 'turn' }
  | { readonly kind: 'paused' }
  | { readonly kind: 'jobs'; readonly running: number; readonly maxJobs: number }
  | { readonly kind: 'memory'; readonly reservedBytes: number; readonly reservationBytes: number }
  | { readonly kind: 'cores'; readonly reservedCores: number; readonly reservationCores: number }
  | { readonly kind: 'pressure'; readonly someAvg10: number }
  | { readonly kind: 'free'; readonly availableBytes: number }
  | { readonly kind: 'unreadable' }
  /** A3.17: no machine that is up reports what the task needs (a GPU, an OS, an architecture). */
  | {
      readonly kind: 'needs';
      /** `feature` (A3.26): something the machine declares, such as `docker` or `git-history`. */
      readonly need: 'unreported' | 'os' | 'arch' | 'gpu' | 'vram' | 'feature';
      readonly wanted: string;
    }
  /** A3.28: the room left is held for unblocking work (`kept`) or for interactive checks (`interactive`). */
  | { readonly kind: 'reserve'; readonly slot: 'kept' | 'interactive'; readonly held: number }
  /** A3.16: the machine is someone's own computer and its person is not away (or has not said). */
  | { readonly kind: 'idle'; readonly unknown: boolean }
  /** A3.15: a tag keeps work off the machine (`untargetable`, a kiosk) or its change window is closed (`window`). */
  | { readonly kind: 'tag'; readonly tag: string; readonly why: 'untargetable' | 'window' };

export interface QueuedJob extends JobSpec {
  readonly position: number;
  readonly reason: WaitReason;
  /** Jobs ahead of it (0 for the head). */
  readonly ahead: number;
  readonly since: Date;
}

export interface AdmissionSnapshot {
  readonly machineId: string;
  readonly reservation: Reservation | null;
  readonly paused: boolean;
  readonly reserved: { readonly memoryBytes: number; readonly cores: number; readonly jobs: number };
  readonly running: readonly RunningJob[];
  readonly queue: readonly QueuedJob[];
}

export class AdmissionRefused extends Error {
  override readonly name = 'AdmissionRefused';
}

const GIB = 1024 ** 3;
export const formatGiB = (bytes: number): string => {
  const value = bytes / GIB;
  return `${value >= 10 || Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)} GiB`;
};

/** The English sentence for a wait (logs and tests; the card renders the structured reason through its copy). */
export function describeWait(label: string, reason: WaitReason, ahead = 0): string {
  const text = ((): string => {
    switch (reason.kind) {
      case 'turn':
        return `${label}: waiting for its turn.`;
      case 'paused':
        return `${label}: admissions are paused.`;
      case 'jobs':
        return `${label}: ${String(reason.running)} of ${String(reason.maxJobs)} jobs running.`;
      case 'memory':
        return `${label}: ${formatGiB(reason.reservedBytes)} of ${formatGiB(reason.reservationBytes)} reserved.`;
      case 'cores':
        return `${label}: ${String(reason.reservedCores)} of ${String(reason.reservationCores)} cores reserved.`;
      case 'pressure':
        return `${label}: under memory pressure (${String(Math.round(reason.someAvg10))}% stalled).`;
      case 'free':
        return `${label}: only ${formatGiB(reason.availableBytes)} free.`;
      case 'unreadable':
        return `${label}: its memory cannot be read right now.`;
      case 'needs':
        return `${label}: no machine reports ${reason.need === 'unreported' ? 'what it has' : `the ${reason.need} it needs (${reason.wanted})`}.`;
      case 'reserve':
        return `${label}: the room left is kept for ${reason.slot === 'kept' ? 'unblocking work' : 'interactive checks'} (${String(reason.held)} ${reason.held === 1 ? 'slot' : 'slots'}).`;
      case 'idle':
        return `${label}: ${reason.unknown ? 'its person has not said whether they are away' : 'its person is at the machine'}.`;
      case 'tag':
        return `${label}: ${reason.why === 'untargetable' ? `machines tagged ${reason.tag} take no work` : `the change window for ${reason.tag} is closed`}.`;
    }
  })();
  return ahead === 0 ? text : `Behind ${String(ahead)} ${ahead === 1 ? 'job' : 'jobs'}; ${text}`;
}

/** Null when `request` fits `reservation` on top of what is `reserved` (null reservation: no cap); else why not. */
export function roomIn(
  reservation: Reservation | null,
  reserved: { readonly memoryBytes: number; readonly cores: number; readonly jobs: number },
  request: ResourceRequest,
  priority: Priority = 'interactive',
  slots: SlotPolicy = NO_SLOTS,
  /**
   * What the running jobs of this priority's class and below hold (A3.28): a hold limits only the work it is held
   * from, so an unblocking job in the kept slot never counts against an interactive check's room. Default: all.
   */
  group: { readonly memoryBytes: number; readonly cores: number; readonly jobs: number } = reserved,
): WaitReason | null {
  if (reservation === null) return null;
  const whole = fitsIn(reservation, reserved, request);
  if (whole !== null) return whole;
  const held = clampSlots(slots, reservation.maxJobs);
  // The whole reservation has room; the part this priority's class may use may not.
  if (fitsIn(usableFor(reservation, held, priority), group, request) === null) return null;
  const hold = heldFrom(held, priority);
  return { kind: 'reserve', slot: hold.by, held: hold.held };
}

function fitsIn(
  reservation: Reservation,
  reserved: { readonly memoryBytes: number; readonly cores: number; readonly jobs: number },
  request: ResourceRequest,
): WaitReason | null {
  if (reserved.jobs + 1 > reservation.maxJobs) {
    return { kind: 'jobs', running: reserved.jobs, maxJobs: reservation.maxJobs };
  }
  if (reserved.memoryBytes + request.memoryBytes > reservation.memoryBytes) {
    return { kind: 'memory', reservedBytes: reserved.memoryBytes, reservationBytes: reservation.memoryBytes };
  }
  if (reserved.cores + request.cores > reservation.cores + 1e-9) {
    return { kind: 'cores', reservedCores: reserved.cores, reservationCores: reservation.cores };
  }
  return null;
}

/** Why a reading counts as memory pressure, or null. */
export function pressureOf(reading: PressureReading, policy: PressurePolicy): WaitReason | null {
  if (reading.someAvg10 !== null && reading.someAvg10 >= policy.maxSomeAvg10) {
    return { kind: 'pressure', someAvg10: reading.someAvg10 };
  }
  if (reading.availableBytes < policy.minAvailableBytes)
    return { kind: 'free', availableBytes: reading.availableBytes };
  return null;
}

/** Why `request` could never fit under `ceiling` (the largest reservation the machine may get), or null. */
export function neverFitsIn(
  whole: Reservation | null,
  request: ResourceRequest,
  label: string,
  priority: Priority = 'unblocking',
  slots: SlotPolicy = NO_SLOTS,
): string | null {
  if (whole === null) return null;
  // What this priority may use of the largest reservation: a background job that only fits by taking the slots held
  // for others can never start here.
  const ceiling = usableFor(whole, clampSlots(slots, whole.maxJobs), priority);
  if (ceiling.maxJobs < 1) return `${label} keeps every slot it has for other work.`;
  if (request.memoryBytes > ceiling.memoryBytes) {
    return `It asks for ${formatGiB(request.memoryBytes)}; ${label} reserves ${formatGiB(ceiling.memoryBytes)}.`;
  }
  if (request.cores > ceiling.cores + 1e-9) {
    return `It asks for ${String(request.cores)} cores; ${label} reserves ${String(ceiling.cores)}.`;
  }
  return null;
}

/** One job waiting in a machine's admission queue. */
export interface Waiter {
  readonly job: JobSpec;
  readonly since: Date;
  readonly seq: number;
  reason: WaitReason;
  readonly resolve: (job: RunningJob) => void;
  readonly reject: (error: Error) => void;
}

export interface AdmissionOptions {
  readonly machineId: string;
  readonly label: string;
  readonly reservation: Reservation | null;
  readonly probe: () => Promise<PressureReading>;
  readonly policy?: PressurePolicy;
  /** How soon a queue blocked only by pressure tries again. */
  readonly pressureRetryMs?: number;
  readonly now?: () => Date;
  /** Called after every change (the board pushes from it). */
  readonly onChange?: () => void;
}
