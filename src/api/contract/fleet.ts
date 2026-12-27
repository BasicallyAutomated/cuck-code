/**
 * The fleet board (DESIGN.md § Resource reservations and the live fleet board): one card per machine the app may
 * run work on — the hub host first, then each connected runner — with its reservation, what is running there, the
 * queue and why each job waits, and how recent jobs ended. W1 ships the hub host's card (ledger A1.10); workers,
 * history sparklines and alerts grow onto the same shapes.
 *
 * Server admins only: the board names projects across organisations.
 */
import type { EnforcementReport } from '../../../packages/tool-host/src/protocol/index.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { FleetPolicyChangeRequest, FleetPolicyData, FleetPolicyDryRun } from './fleet-policy.ts';
import type {
  AddFleetNoteRequest,
  EditFleetNoteRequest,
  FleetIdleAlarm,
  FleetInversion,
  FleetMachineNote,
  FleetNoteHistory,
  FleetOrphan,
  FleetSlots,
  SetFleetSlotsRequest,
} from './fleet-ops.ts';

/** `unblocking` (A3.28): work that fixes the build's own tooling or a gate; it goes ahead of everything, in a kept slot. */
export type FleetPriority = 'unblocking' | 'interactive' | 'unattended' | 'background';

/** A budget for the app on one machine. */
export interface FleetReservation {
  readonly memoryBytes: number;
  readonly cores: number;
  readonly maxJobs: number;
}

/** What the machine's engine can enforce (the runner detects it; the board says it plainly). */
export interface FleetEngine {
  readonly engine: 'docker' | 'podman';
  readonly version: string;
  readonly mode: 'rootful' | 'rootless';
  readonly runtime: string;
  readonly cpuCap: boolean;
  /** Plain-language limits ("No CPU cap: …"). */
  readonly notes: readonly string[];
}

/** The card's bar: the app's use, everything else's, and free. Bytes; the three add up to the machine's total. */
export interface FleetMemoryBar {
  readonly totalBytes: number;
  readonly appBytes: number;
  readonly otherBytes: number;
  readonly freeBytes: number;
}

/**
 * How a job is held to its request: `sandbox` (Docker caps, hard), `direct` (the machine's systemd scope or Job
 * Object, as hard as its enforcement says), `full` (an SSH shell: counted against the reservation, watched, never
 * capped — monitor only).
 */
export type FleetContainment = 'sandbox' | 'direct' | 'full';

export interface FleetJob {
  readonly id: Id;
  readonly label: string;
  readonly projectId: Id | null;
  /** The agent session (or subagent) it runs for: the board links to it. */
  readonly sessionId: Id | null;
  readonly containment: FleetContainment;
  /** Frozen by the pressure ladder (cgroup freeze, or SIGSTOP) until the machine is calm again. */
  readonly frozen: boolean;
  readonly priority: FleetPriority;
  readonly request: { readonly memoryBytes: number; readonly cores: number };
  readonly admittedAt: IsoTimestamp;
  /** Measured now, when the runner reported it. */
  readonly memoryBytes: number | null;
}

/** Why a queued job waits. */
export type FleetWaitReason =
  | { readonly kind: 'turn' }
  | { readonly kind: 'paused' }
  | { readonly kind: 'jobs'; readonly running: number; readonly maxJobs: number }
  | { readonly kind: 'memory'; readonly reservedBytes: number; readonly reservationBytes: number }
  | { readonly kind: 'cores'; readonly reservedCores: number; readonly reservationCores: number }
  | { readonly kind: 'pressure'; readonly someAvg10: number }
  | { readonly kind: 'free'; readonly availableBytes: number }
  | { readonly kind: 'unreadable' }
  /** Placement by capability (A3.17): no machine that is up reports what the task needs. */
  | {
      readonly kind: 'needs';
      /** `feature` (A3.26): something the machine must declare it has, such as `docker` or `git-history`. */
      readonly need: 'unreported' | 'os' | 'arch' | 'gpu' | 'vram' | 'feature';
      readonly wanted: string;
    }
  /** A3.28: the room left is held for unblocking work (`kept`) or for interactive checks (`interactive`). */
  | { readonly kind: 'reserve'; readonly slot: 'kept' | 'interactive'; readonly held: number }
  /** Idle-only machine (A3.16): its person is at it, or has not said whether they are away. */
  | { readonly kind: 'idle'; readonly unknown: boolean }
  /** A tag (A3.15): a kiosk takes no work, or the change window of a tag is closed. */
  | { readonly kind: 'tag'; readonly tag: string; readonly why: 'untargetable' | 'window' };

export interface FleetQueuedJob {
  readonly id: Id;
  readonly label: string;
  readonly priority: FleetPriority;
  readonly request: { readonly memoryBytes: number; readonly cores: number };
  /** 1 = next. */
  readonly position: number;
  /** Jobs ahead of it: the head names the blocker, the rest wait behind it. */
  readonly ahead: number;
  readonly reason: FleetWaitReason;
  readonly since: IsoTimestamp;
}

/** How a job ended when it did not end by itself. */
export type FleetEndReason =
  | {
      readonly kind: 'thrash-killed';
      readonly capBytes: number | null;
      readonly stalledPercent: number;
      readonly windowSeconds: number;
    }
  | { readonly kind: 'oom-killed'; readonly capBytes: number; readonly usedBytes: number | null }
  | { readonly kind: 'idle-stopped'; readonly idleSeconds: number }
  | { readonly kind: 'exec-timeout'; readonly limitSeconds: number }
  | { readonly kind: 'pressure-stopped'; readonly someAvg10: number }
  | { readonly kind: 'stopped-by'; readonly by: 'person' | 'agent' }
  /** A3.27: it served only its owner, the owner died, and the grace period ran out. */
  | { readonly kind: 'orphan-stopped'; readonly graceSeconds: number };

export interface FleetEnded {
  readonly id: Id;
  readonly label: string;
  readonly end: FleetEndReason;
  readonly at: IsoTimestamp;
}

/** A window of a reservation schedule (business time: the schedule's own zone). ISO weekdays, 1 = Monday. */
export interface FleetScheduleWindow {
  readonly id: string;
  readonly days: readonly number[];
  /** Minutes after local midnight; an end at or before the start crosses midnight. */
  readonly startMinute: number;
  readonly endMinute: number;
  readonly reservation: FleetReservation;
}

export interface FleetSchedule {
  /** IANA zone the windows are read in. */
  readonly timeZone: string;
  readonly windows: readonly FleetScheduleWindow[];
}

/** The pressure ladder's step (§ Resource reservations › Pressure from outside). */
export type FleetPressureStep = 'normal' | 'tight' | 'shedding' | 'stopped';

/** One GPU as `nvidia-smi` reports it. */
export interface FleetGpu {
  readonly index: number;
  readonly name: string;
  readonly totalBytes: number;
  readonly usedBytes: number;
}

/** One 5-minute bucket of the 24-hour sparkline: each value is the bucket's peak. */
export interface FleetSparkPoint {
  readonly at: IsoTimestamp;
  readonly appBytes: number;
  readonly otherBytes: number;
  readonly reservedBytes: number;
  readonly someAvg10: number | null;
}

export type FleetEventKind =
  | 'admitted'
  | 'waited'
  | 'ended'
  | 'killed'
  | 'paused'
  | 'resumed'
  | 'reservation'
  | 'schedule'
  | 'pressure'
  | 'frozen'
  | 'thawed'
  | 'stopped'
  | 'control-missing'
  /** A3.26: a pin with no stated reason moved to a fit machine (`detail.from`). */
  | 'spilled'
  /** A3.26: work waited while this machine sat idle (`detail.reason`). */
  | 'idle-alarm'
  /** A3.28: an urgent job waited behind a lower-priority one here (`detail.waiting`, `detail.holder`). */
  | 'inversion'
  /** A3.27: a job's owner died (`detail.outcome`). */
  | 'orphaned';

/** One line of the machine's event list; `detail` holds the facts the board words through its copy. */
export interface FleetEventItem {
  readonly at: IsoTimestamp;
  readonly kind: FleetEventKind;
  readonly jobId: Id | null;
  readonly detail: Readonly<Record<string, string | number | null>>;
}

export interface FleetMachine {
  readonly id: Id;
  readonly label: string;
  /** The machine the server itself runs on: it always has a reservation. */
  readonly isHub: boolean;
  /** A runner is connected (the hub host's card shows without one: the server reads its own host). */
  readonly online: boolean;
  readonly engine: FleetEngine | null;
  readonly cores: number | null;
  readonly memory: FleetMemoryBar | null;
  /** Linux PSI, percent (avg10); null where the machine has none. */
  readonly pressure: { readonly someAvg10: number; readonly fullAvg10: number } | null;
  /** In force now (the schedule's window, or the base). Null: off (monitored only). Never null for the hub host. */
  readonly reservation: FleetReservation | null;
  /** What applies outside every schedule window. */
  readonly baseReservation: FleetReservation | null;
  readonly schedule: FleetSchedule | null;
  /** The window in force now, or null for the base. */
  readonly activeWindowId: string | null;
  readonly pressureStep: FleetPressureStep;
  /** How firmly the machine caps a job (its tool host's probe), or null before it reported. */
  readonly enforcement: EnforcementReport | null;
  readonly gpus: readonly FleetGpu[];
  /** The last 24 hours, oldest first. */
  readonly history: readonly FleetSparkPoint[];
  /** Newest first. */
  readonly events: readonly FleetEventItem[];
  readonly reserved: { readonly memoryBytes: number; readonly cores: number; readonly jobs: number };
  readonly paused: boolean;
  readonly jobs: readonly FleetJob[];
  readonly queue: readonly FleetQueuedJob[];
  /** Newest first. */
  readonly recent: readonly FleetEnded[];
  /** A3.25: notes left by people and agents, oldest first. */
  readonly notes?: readonly FleetMachineNote[] | undefined;
  /** A3.26: what the machine declares it has (`docker`, `git-history`), which a job may need. */
  readonly features?: readonly string[] | undefined;
  /** A3.28: the slots it holds back for unblocking work and interactive checks. */
  readonly slots?: FleetSlots | undefined;
}

/** A job waiting for ANY machine (the scheduler's queue), with the closest machine and why it waits there. */
export interface FleetPlacementWait {
  readonly id: Id;
  readonly label: string;
  readonly priority: FleetPriority;
  readonly request: { readonly memoryBytes: number; readonly cores: number };
  readonly gpu: boolean;
  readonly position: number;
  readonly machineId: Id | null;
  readonly reason: FleetWaitReason;
  readonly since: IsoTimestamp;
}

/** What GET /v1/fleet answers. */
export interface FleetData {
  readonly machines: readonly FleetMachine[];
  /** Jobs waiting for whichever machine frees first. */
  readonly queue: readonly FleetPlacementWait[];
  /** When this server started keeping history (the board says "since"). */
  readonly historySince: IsoTimestamp;
  readonly generatedAt: IsoTimestamp;
  /** A3.26: work waiting while a machine that could run it sits idle, and why it cannot go there. */
  readonly alarms?: readonly FleetIdleAlarm[] | undefined;
  /** A3.28: urgent jobs waiting behind lower-priority holders. */
  readonly inversions?: readonly FleetInversion[] | undefined;
  /** A3.27: jobs whose owner died, and what happened to each (newest first). */
  readonly orphans?: readonly FleetOrphan[] | undefined;
}

/** PUT /v1/fleet/machines/:machineId/reservation. Null turns it off, which the hub host refuses. */
export interface SetFleetReservationRequest {
  readonly reservation: FleetReservation | null;
}

/** PUT /v1/fleet/machines/:machineId/schedule. Null removes it (the base applies at all times). */
export interface SetFleetScheduleRequest {
  readonly schedule: FleetSchedule | null;
}

/** PUT /v1/fleet/machines/:machineId/paused. */
export interface SetFleetPausedRequest {
  readonly paused: boolean;
}

// @gen:types

export const fleetApi = defineApi({
  endpoints: {
    getFleet: endpoint.get('/v1/fleet').returns<FleetData>(),
    setFleetReservation: endpoint
      .put('/v1/fleet/machines/:machineId/reservation')
      .body<SetFleetReservationRequest>()
      .returns<FleetMachine>(),
    setFleetSchedule: endpoint
      .put('/v1/fleet/machines/:machineId/schedule')
      .body<SetFleetScheduleRequest>()
      .returns<FleetMachine>(),
    setFleetPaused: endpoint
      .put('/v1/fleet/machines/:machineId/paused')
      .body<SetFleetPausedRequest>()
      .returns<FleetMachine>(),
    stopFleetJob: endpoint.post('/v1/fleet/machines/:machineId/jobs/:jobId/stop').returns<FleetMachine>(),
    getFleetPolicy: endpoint.get('/v1/fleet/policy').returns<FleetPolicyData>(),
    previewFleetPolicy: endpoint
      .post('/v1/fleet/policy/preview')
      .body<FleetPolicyChangeRequest>()
      .returns<FleetPolicyDryRun>(),
    setFleetPolicy: endpoint.put('/v1/fleet/policy').body<FleetPolicyChangeRequest>().returns<FleetPolicyData>(),
    addFleetNote: endpoint
      .post('/v1/fleet/machines/:machineId/notes')
      .body<AddFleetNoteRequest>()
      .returns<FleetMachineNote>(),
    editFleetNote: endpoint
      .put('/v1/fleet/machines/:machineId/notes/:noteId')
      .body<EditFleetNoteRequest>()
      .returns<FleetMachineNote>(),
    removeFleetNote: endpoint.delete('/v1/fleet/machines/:machineId/notes/:noteId').returns<FleetMachine>(),
    getFleetNoteHistory: endpoint
      .get('/v1/fleet/machines/:machineId/notes/:noteId/history')
      .returns<FleetNoteHistory>(),
    setFleetSlots: endpoint
      .put('/v1/fleet/machines/:machineId/slots')
      .body<SetFleetSlotsRequest>()
      .returns<FleetMachine>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getFleet: (options?: RequestOptions) => request('getFleet', {}, options),
    setFleetReservation: (machineId: Id, body: SetFleetReservationRequest, options?: RequestOptions) =>
      request('setFleetReservation', { path: { machineId }, body }, options),
    setFleetSchedule: (machineId: Id, body: SetFleetScheduleRequest, options?: RequestOptions) =>
      request('setFleetSchedule', { path: { machineId }, body }, options),
    setFleetPaused: (machineId: Id, body: SetFleetPausedRequest, options?: RequestOptions) =>
      request('setFleetPaused', { path: { machineId }, body }, options),
    stopFleetJob: (machineId: Id, jobId: Id, options?: RequestOptions) =>
      request('stopFleetJob', { path: { machineId, jobId } }, options),
    getFleetPolicy: (options?: RequestOptions) => request('getFleetPolicy', {}, options),
    previewFleetPolicy: (body: FleetPolicyChangeRequest, options?: RequestOptions) =>
      request('previewFleetPolicy', { body }, options),
    setFleetPolicy: (body: FleetPolicyChangeRequest, options?: RequestOptions) =>
      request('setFleetPolicy', { body }, options),
    addFleetNote: (machineId: Id, body: AddFleetNoteRequest, options?: RequestOptions) =>
      request('addFleetNote', { path: { machineId }, body }, options),
    editFleetNote: (machineId: Id, noteId: Id, body: EditFleetNoteRequest, options?: RequestOptions) =>
      request('editFleetNote', { path: { machineId, noteId }, body }, options),
    removeFleetNote: (machineId: Id, noteId: Id, options?: RequestOptions) =>
      request('removeFleetNote', { path: { machineId, noteId } }, options),
    getFleetNoteHistory: (machineId: Id, noteId: Id, options?: RequestOptions) =>
      request('getFleetNoteHistory', { path: { machineId, noteId } }, options),
    setFleetSlots: (machineId: Id, body: SetFleetSlotsRequest, options?: RequestOptions) =>
      request('setFleetSlots', { path: { machineId }, body }, options),
    // @gen:client
  }),
});
