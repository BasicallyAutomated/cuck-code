/**
 * Work waiting while a machine that could run it sits idle (ledger A3.26), and priority inversion (A3.28). Pure: both
 * are read from the scheduler's queue, the machines' admissions and the placement gate at one moment.
 *
 * IDLE-WHILE-WAITING. A machine is idle for a waiting job when it is online, not paused, held or under pressure, and
 * has room for the job (a reservation with room, or no reservation and nothing running). For each job that has
 * waited past `alarmAfterMs` while such a machine exists, the alarm names, per idle machine, every reason the job
 * cannot go there:
 *   - `pinned`        the job names another machine (with the reason it stated, or none: then it spills at `spillsAt`)
 *   - `not-opted-in`  the machine has no reservation and the job does not name it
 *   - `gate`          the placement gate bars it (a missing capability such as `docker` or `git-history`, the idle
 *                     gate, a tag), or the room left is held for others (`reserve`)
 *   - `too-big`       the job could never fit the machine's largest reservation
 * An idle machine with none of these is a scheduler that has not tried yet (`none`); it takes the job on its next pump.
 *
 * INVERSION. An urgent job (unblocking or interactive) that waits for room on every machine that could take it, while
 * a lower-priority job holds that room: both are named, the holder being the newest such job on the machine.
 */
import { pressureOf, PRIORITY_ORDER, type Priority, type ResourceRequest, type WaitReason } from './admission-types.ts';
import type { Admission, PressurePolicy, PressureReading } from './admission.ts';
import type { PlacementGate } from './policy-service.ts';
import type { PlacementJob, QueuedPlacement } from './scheduler.ts';

export const DEFAULT_ALARM_AFTER_MS = 60_000;

export type IdleBlocker =
  | {
      readonly kind: 'pinned';
      readonly to: string;
      /** The reason the job gave for its pin; null: it gave none (a preference that spills). */
      readonly stated: string | null;
    }
  | { readonly kind: 'not-opted-in' }
  | { readonly kind: 'gate'; readonly reason: WaitReason }
  | { readonly kind: 'too-big' }
  | { readonly kind: 'none' };

export interface IdleMachineVerdict {
  readonly machineId: string;
  readonly label: string;
  readonly blockers: readonly IdleBlocker[];
}

export interface IdleAlarm {
  readonly jobId: string;
  readonly label: string;
  readonly priority: Priority;
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly since: Date;
  /** The machine it is closest to, and why it waits there. */
  readonly waitingOn: string | null;
  readonly reason: WaitReason;
  /** The idle machines it could not go to, and why. */
  readonly idle: readonly IdleMachineVerdict[];
  /** When an unstated pin may go elsewhere (null: it never moves, or it names no machine, or it already spilled). */
  readonly spillsAt: Date | null;
}

export interface InversionJob {
  readonly id: string;
  readonly label: string;
  readonly priority: Priority;
}

export interface Inversion {
  readonly machineId: string;
  /** The waiting job's session (its person is told), or null. */
  readonly sessionId: string | null;
  readonly waiting: InversionJob;
  readonly holder: InversionJob;
  readonly since: Date;
}

/** One machine as the alarms read it. */
export interface AlarmMachine {
  readonly id: string;
  readonly label: string;
  readonly online: boolean;
  readonly admission: Admission;
  /** The last reading (null: never read). */
  readonly last: PressureReading | null;
}

export interface AlarmInput {
  readonly queue: readonly QueuedPlacement[];
  readonly machines: readonly AlarmMachine[];
  readonly gate: PlacementGate | null;
  readonly pressure: PressurePolicy;
  readonly nowMs: number;
  readonly alarmAfterMs: number;
  readonly spillAt: (job: PlacementJob, since: Date, spilled: boolean) => Date | null;
}

const ROOM_KINDS = new Set<WaitReason['kind']>(['jobs', 'memory', 'cores', 'reserve']);

/** Whether `machine` sits idle for `request`: up, admitting, calm, with room. */
export function isIdleFor(machine: AlarmMachine, request: ResourceRequest, pressure: PressurePolicy): boolean {
  if (!machine.online) return false;
  const admission = machine.admission;
  if (admission.isPaused() || admission.isHeld()) return false;
  if (machine.last !== null && pressureOf(machine.last, pressure) !== null) return false;
  const snapshot = admission.snapshot();
  if (snapshot.reservation === null) return snapshot.running.length === 0;
  // Room in the whole reservation, before any hold: a machine whose only room is held is still idle for the alarm
  // (and the hold is named as the reason).
  return admission.roomFor(request, 'unblocking') === null;
}

/** Every reason `job` cannot go to `machine` (empty: nothing stops it). */
export function blockersOn(
  machine: AlarmMachine,
  entry: QueuedPlacement,
  gate: PlacementGate | null,
): readonly IdleBlocker[] {
  const job = entry.job;
  const blockers: IdleBlocker[] = [];
  const named = job.machineId === machine.id;
  if (job.machineId !== null && !named && !entry.spilled)
    blockers.push({ kind: 'pinned', to: job.machineId, stated: job.pinReason ?? null });
  if (!named && machine.admission.snapshot().reservation === null) blockers.push({ kind: 'not-opted-in' });
  if (!machine.admission.canEverFit(job.request, job.priority)) blockers.push({ kind: 'too-big' });
  const barred = gate?.verdict(machine.id, job) ?? null;
  if (barred !== null) blockers.push({ kind: 'gate', reason: barred });
  const room = machine.admission.roomFor(job.request, job.priority);
  if (room?.kind === 'reserve') blockers.push({ kind: 'gate', reason: room });
  return blockers;
}

/** The jobs that have waited past the alarm time while some machine that is not theirs sat idle. */
export function idleAlarms(input: AlarmInput): readonly IdleAlarm[] {
  const alarms: IdleAlarm[] = [];
  for (const entry of input.queue) {
    if (input.nowMs - entry.since.getTime() < input.alarmAfterMs) continue;
    const idle = input.machines
      .filter((machine) => isIdleFor(machine, entry.job.request, input.pressure))
      .map((machine): IdleMachineVerdict => {
        const blockers = blockersOn(machine, entry, input.gate);
        return {
          machineId: machine.id,
          label: machine.label,
          blockers: blockers.length > 0 ? blockers : [{ kind: 'none' }],
        };
      });
    if (idle.length === 0) continue;
    alarms.push({
      jobId: entry.job.id,
      label: entry.job.label,
      priority: entry.job.priority,
      projectId: entry.job.projectId,
      sessionId: entry.job.sessionId ?? null,
      since: entry.since,
      waitingOn: entry.machineId,
      reason: entry.reason,
      idle,
      spillsAt: input.spillAt(entry.job, entry.since, entry.spilled),
    });
  }
  return alarms;
}

const urgent = (priority: Priority): boolean => PRIORITY_ORDER[priority] <= PRIORITY_ORDER.interactive;

/** The proof's switch: without comparing ranks (its mutant) every holder counts, of any priority. */
export interface InversionRules {
  readonly byPriority: boolean;
}

export const INVERSION_RULES: InversionRules = { byPriority: true };

/** Lower-priority holders of the room `waiting` needs on `machine`, newest first. */
function holdersBelow(machine: AlarmMachine, priority: Priority, rules: InversionRules): readonly InversionJob[] {
  return machine.admission
    .snapshot()
    .running.filter((job) => !rules.byPriority || PRIORITY_ORDER[job.priority] > PRIORITY_ORDER[priority])
    .sort((a, b) => b.admittedAt.getTime() - a.admittedAt.getTime())
    .map((job) => ({ id: job.id, label: job.label, priority: job.priority }));
}

/**
 * Urgent jobs waiting behind lower-priority holders: in the scheduler's queue (every machine it could go to is short
 * of room, and one of them is held by lower-priority work) and in each machine's own queue.
 */
export function inversions(
  input: {
    readonly queue: readonly QueuedPlacement[];
    readonly machines: readonly AlarmMachine[];
    readonly gate: PlacementGate | null;
    readonly candidates: (entry: QueuedPlacement) => readonly AlarmMachine[];
  },
  rules: InversionRules = INVERSION_RULES,
): readonly Inversion[] {
  const found: Inversion[] = [];
  for (const entry of input.queue) {
    if (!urgent(entry.job.priority)) continue;
    const usable = input
      .candidates(entry)
      .filter((machine) => machine.online && (input.gate?.verdict(machine.id, entry.job) ?? null) === null);
    if (usable.length === 0) continue;
    const short = usable.map((machine) => ({
      machine,
      room: machine.admission.roomFor(entry.job.request, entry.job.priority),
    }));
    // Somewhere has room (it waits for pressure, or its turn): not an inversion.
    if (short.some(({ room }) => room === null || !ROOM_KINDS.has(room.kind))) continue;
    for (const { machine } of short) {
      const holder = holdersBelow(machine, entry.job.priority, rules)[0];
      if (holder === undefined) continue;
      found.push({
        machineId: machine.id,
        sessionId: entry.job.sessionId ?? null,
        waiting: { id: entry.job.id, label: entry.job.label, priority: entry.job.priority },
        holder,
        since: entry.since,
      });
      break;
    }
  }
  for (const machine of input.machines) {
    for (const waiting of machine.admission.snapshot().queue) {
      if (!urgent(waiting.priority) || waiting.ahead > 0) continue;
      if (!ROOM_KINDS.has(waiting.reason.kind)) continue;
      const holder = holdersBelow(machine, waiting.priority, rules)[0];
      if (holder === undefined) continue;
      found.push({
        machineId: machine.id,
        sessionId: waiting.sessionId ?? null,
        waiting: { id: waiting.id, label: waiting.label, priority: waiting.priority },
        holder,
        since: waiting.since,
      });
    }
  }
  return found;
}

/** The English sentence for an inversion (logs, events and the attention item's title). */
export function describeInversion(inversion: Inversion, label: string): string {
  return `${inversion.waiting.label} (${inversion.waiting.priority}) waits on ${label} behind ${inversion.holder.label} (${inversion.holder.priority}).`;
}

/** The English sentence for an alarm. */
export function describeAlarm(alarm: IdleAlarm): string {
  const machines = alarm.idle
    .map((verdict) => `${verdict.label} (${verdict.blockers.map(blockerWords).join('; ')})`)
    .join(', ');
  return `${alarm.label} waits while ${machines} ${alarm.idle.length === 1 ? 'sits' : 'sit'} idle.`;
}

function blockerWords(blocker: IdleBlocker): string {
  switch (blocker.kind) {
    case 'pinned':
      return blocker.stated === null
        ? `pinned to ${blocker.to} for no stated reason`
        : `pinned to ${blocker.to}: ${blocker.stated}`;
    case 'not-opted-in':
      return 'not opted in';
    case 'too-big':
      return 'too big for it';
    case 'none':
      return 'nothing stops it';
    case 'gate':
      switch (blocker.reason.kind) {
        case 'needs':
          return `missing ${blocker.reason.need === 'feature' ? blocker.reason.wanted : blocker.reason.need}`;
        case 'idle':
          return 'its person is at it';
        case 'tag':
          return `tag ${blocker.reason.tag}`;
        case 'reserve':
          return blocker.reason.slot === 'kept'
            ? 'its room is kept for unblocking work'
            : 'its room is kept for interactive checks';
        default:
          return blocker.reason.kind;
      }
  }
}
