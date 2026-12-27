/**
 * One machine on the fleet board as the service holds it: its admission, where its numbers come from, its base
 * reservation and schedule, the pressure ladder, its history, its job control, and the card built from all of it
 * (src/api/contract/fleet.ts `FleetMachine`). ./service.ts owns the set of machines and the clock.
 */
import type { RulesAdmitter } from './rules-version.ts';
import type { EnforcementReport } from '../../../packages/tool-host/src/protocol/index.ts';
import type { FleetEnded, FleetEngine, FleetMachine } from '../../../src/api/contract/index.ts';
import { Admission, DEFAULT_PRESSURE_POLICY, type PressureReading, type Reservation } from './admission.ts';
import { MachineHistory } from './history.ts';
import type { GpuStats, HostStats } from './host.ts';
import { PressureLadder } from './ladder.ts';
import type { FleetDb } from './repo.ts';
import type { ReservationSchedule } from './schedule.ts';
import type { FleetPolicyDb } from './policy-repo.ts';
import type { FleetScheduleDb } from './schedules-repo.ts';
import type { IdleAlarm, Inversion } from './alarms.ts';
import type { FleetNotesDb, NoteRules } from './notes.ts';
import type { LeaseLiveness, OrphanRules, OrphanStore } from './orphans.ts';
import type { FleetSlotsDb } from './slots-repo.ts';

/** What ./core.ts's FleetCore (and so ./service.ts's FleetService) is built from. */
export interface FleetServiceOptions {
  readonly db: FleetDb & FleetScheduleDb;
  /** The policy tables (A3.15, A3.16); without it the policy lives in memory only (tests). */
  readonly policyDb?: FleetPolicyDb;
  readonly now: () => Date;
  /** The hub host's numbers (tests pass a fixed or a pressured host). */
  readonly hubStats?: StatsSource;
  readonly hubLabel?: string;
  readonly onChange?: () => void;
  /** Default true: a 1 s clock drives schedules, sampling and the ladder. Tests pass false and call `tick()`. */
  readonly timers?: boolean;
  /** A3.25 notes and A3.28 slot holds (migration 0004); without them they live in memory only (tests). */
  readonly notesDb?: FleetNotesDb;
  readonly slotsDb?: FleetSlotsDb;
  readonly noteRules?: NoteRules;
  /** A3.27: who says whether a job's owning lease is alive, besides the fleet's own heartbeats (machine leases). */
  readonly liveness?: LeaseLiveness;
  readonly orphanGraceMs?: number;
  /** How long an owner the fleet hears from directly stays alive without a beat (default 30 s). */
  readonly heartbeatTtlMs?: number;
  readonly orphanRules?: OrphanRules;
  /** A3.27: orphan records kept past a restart (the machines module's table); without it, in memory only. */
  readonly orphanStore?: OrphanStore;
  /** A3.26: how long a job waits before the idle-while-waiting alarm names it (default 60 s). */
  readonly alarmAfterMs?: number;
  /** A3.26: how long a pin with no stated reason waits for its machine before it spills (default 180 s). */
  readonly spillAfterMs?: number;
  /** A3.30: the rules version each placed job is admitted under (./rules-version-rollout.ts); none: the scheduler's own. */
  readonly rules?: RulesAdmitter;
  /** A3.26/A3.28: each new alarm or inversion, once (the module files it in the attention inbox). */
  readonly onAlert?: (alert: FleetAlert) => void;
}

/** What the fleet raises to people (A3.26, A3.28): once per job and kind until it clears. */
export type FleetAlert =
  | { readonly kind: 'idle'; readonly alarm: IdleAlarm; readonly text: string }
  | { readonly kind: 'inversion'; readonly inversion: Inversion; readonly text: string };

/** Where a machine's numbers come from: the hub reads its own host; a worker asks its runner. */
export type StatsSource = () => Promise<HostStats>;

/**
 * What can be done to a running job on a machine (the sandboxes module: the runner; a worker: its tool host). Each
 * answers false when the machine cannot do it, and the board records that instead of pretending.
 */
export interface JobControl {
  freeze(jobId: string): Promise<boolean>;
  thaw(jobId: string): Promise<boolean>;
  stop(jobId: string): Promise<boolean>;
}

export interface MachineState {
  readonly id: string;
  label: string;
  readonly isHub: boolean;
  readonly admission: Admission;
  stats: StatsSource | null;
  engine: FleetEngine | null;
  online: boolean;
  last: HostStats | null;
  readonly measured: Map<string, number>;
  readonly recent: FleetEnded[];
  base: Reservation | null;
  schedule: ReservationSchedule | null;
  windowId: string | null;
  readonly ladder: PressureLadder;
  readonly history: MachineHistory;
  control: JobControl | null;
  /** A board view keeps it sampled every 2 s until then. */
  watchedUntilMs: number;
  /** Who paired it (a worker's owner sees it in `get_fleet_resources`); null for the hub host. */
  ownerId: string | null;
}

export function newMachine(input: {
  readonly id: string;
  readonly label: string;
  readonly isHub: boolean;
  readonly reservation: Reservation | null;
  readonly now: () => Date;
  readonly onChange: () => void;
}): MachineState {
  const machine: MachineState = {
    id: input.id,
    label: input.label,
    isHub: input.isHub,
    stats: null,
    engine: null,
    online: false,
    last: null,
    measured: new Map(),
    recent: [],
    base: input.reservation,
    schedule: null,
    windowId: null,
    ladder: new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY }),
    history: new MachineHistory(),
    control: null,
    watchedUntilMs: 0,
    ownerId: null,
    admission: new Admission({
      machineId: input.id,
      label: input.label,
      reservation: input.reservation,
      probe: async (): Promise<PressureReading> => readStats(machine),
      now: input.now,
      onChange: input.onChange,
    }),
  };
  return machine;
}

/** Reads the machine's numbers now (and keeps them as its last); throws when it has no source. */
export async function readStats(machine: MachineState): Promise<HostStats> {
  if (machine.stats === null) throw new Error('no stats source');
  machine.last = await machine.stats();
  return machine.last;
}

export const enforcementOf = (machine: MachineState): EnforcementReport | null => machine.last?.enforcement ?? null;
export const gpusOf = (machine: MachineState): readonly GpuStats[] => machine.last?.gpus ?? [];

/** The board's card for one machine. */
export function cardOf(machine: MachineState, nowMs: number): FleetMachine {
  const stats = machine.last;
  const snapshot = machine.admission.snapshot();
  const appBytes = [...machine.measured.values()].reduce((sum, bytes) => sum + bytes, 0);
  const frozen = machine.ladder.frozen();
  return {
    id: machine.id,
    label: machine.label,
    isHub: machine.isHub,
    online: machine.online,
    engine: machine.engine,
    cores: stats?.cores ?? null,
    memory:
      stats === null
        ? null
        : {
            totalBytes: stats.totalBytes,
            appBytes: Math.min(appBytes, stats.totalBytes - stats.availableBytes),
            otherBytes: Math.max(0, stats.totalBytes - stats.availableBytes - appBytes),
            freeBytes: stats.availableBytes,
          },
    pressure: pressureOf(stats),
    reservation: snapshot.reservation,
    baseReservation: machine.base,
    schedule: machine.schedule,
    activeWindowId: machine.windowId,
    pressureStep: machine.ladder.step,
    enforcement: enforcementOf(machine),
    gpus: gpusOf(machine),
    history: machine.history.sparkline(nowMs).map((point) => ({
      at: new Date(point.atMs).toISOString(),
      appBytes: point.appBytes,
      otherBytes: point.otherBytes,
      reservedBytes: point.reservedBytes,
      someAvg10: point.someAvg10,
    })),
    events: machine.history.events().map((event) => ({
      at: new Date(event.atMs).toISOString(),
      kind: event.kind,
      jobId: event.jobId,
      detail: event.detail,
    })),
    reserved: snapshot.reserved,
    paused: snapshot.paused,
    jobs: snapshot.running.map((job) => ({
      id: job.id,
      label: job.label,
      projectId: job.projectId,
      sessionId: job.sessionId ?? null,
      containment: job.containment ?? 'sandbox',
      frozen: frozen.has(job.id),
      priority: job.priority,
      request: job.request,
      admittedAt: job.admittedAt.toISOString(),
      memoryBytes: machine.measured.get(job.id) ?? null,
    })),
    queue: snapshot.queue.map((job) => ({
      id: job.id,
      label: job.label,
      priority: job.priority,
      request: job.request,
      position: job.position,
      ahead: job.ahead,
      reason: job.reason,
      since: job.since.toISOString(),
    })),
    recent: [...machine.recent],
  };
}

function pressureOf(stats: HostStats | null): FleetMachine['pressure'] {
  if (stats === null) return null;
  const { someAvg10, fullAvg10 } = stats;
  return someAvg10 === null ? null : { someAvg10, fullAvg10: fullAvg10 ?? 0 };
}
