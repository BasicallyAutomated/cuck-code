/**
 * What `get_fleet_resources` reads (ledger A3.12): each machine the caller may see, with its reservation, use and
 * queue, and how many it may NOT see. The host answers it (the server's fleet: server/features/fleet/placement.ts);
 * the runtime only knows this shape, so it imports nothing from the server.
 *
 * The source is the host's `PlacementPort` when it also implements `FleetResourcesSource` (the one object that
 * places work also knows where work runs). A runtime whose placement cannot answer has no fleet tool.
 */
import type { PlacementPort, RuntimePorts } from '../../ports.ts';
import type { AgentSession } from '../../types.ts';

export type FleetLevel = 'hard' | 'weak' | 'none';
export type FleetPressureStep = 'normal' | 'tight' | 'shedding' | 'stopped';
/** `unblocking` (A3.28): a fix to the build's own tooling or a gate, ahead of everything. */
export type FleetPriority = 'unblocking' | 'interactive' | 'unattended' | 'background';

export interface FleetAmount {
  readonly memoryBytes: number;
  readonly cores: number;
}

export interface FleetRunningJob {
  readonly id: string;
  readonly label: string;
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly priority: FleetPriority;
  readonly containment: 'sandbox' | 'direct' | 'full';
  readonly request: FleetAmount;
  /** Measured now, or null when the machine did not report it. */
  readonly memoryBytes: number | null;
  readonly frozen: boolean;
  /** Milliseconds since the epoch. */
  readonly since: number;
}

/** A note on a machine (A3.25): a quirk, a rule, what it can and cannot run, how to reach it. */
export interface FleetNoteView {
  readonly id: string;
  readonly body: string;
  /** Who wrote it last, and whether that was an agent (AI-written). */
  readonly by: string;
  readonly aiWritten: boolean;
  /** The day of its last edit (YYYY-MM-DD). */
  readonly date: string;
  /** 1 until edited; an edit keeps the earlier text in its history. */
  readonly revision: number;
}

export interface FleetWaitingJob {
  readonly id: string;
  readonly label: string;
  readonly priority: FleetPriority;
  readonly request: FleetAmount;
  /** 1 = next. */
  readonly position: number;
  /** Why it waits, in one English sentence ("vega: 14 GiB of 16 GiB reserved."). */
  readonly reason: string;
}

export interface FleetMachineResources {
  readonly machineId: string;
  readonly label: string;
  readonly isHub: boolean;
  readonly online: boolean;
  /** In force now (a schedule window's, or the base); null = off, monitored only, nothing is capped. */
  readonly reservation: (FleetAmount & { readonly maxJobs: number }) | null;
  /** The schedule window in force, or null for the base. */
  readonly scheduleWindow: string | null;
  /** The sum of what running jobs asked for. */
  readonly reserved: FleetAmount & { readonly jobs: number };
  /** The machine's memory now, or null before it reported. */
  readonly memory: { readonly totalBytes: number; readonly freeBytes: number; readonly appBytes: number } | null;
  /** Linux PSI `some` avg10 percent (null where there is none), and the pressure ladder's step. */
  readonly pressure: { readonly someAvg10: number | null; readonly step: FleetPressureStep };
  readonly paused: boolean;
  /** How firmly it caps a job per resource, or null before its tool host probed. */
  readonly enforcement: Readonly<Record<'memory' | 'cpu' | 'pids' | 'gpu', FleetLevel>> | null;
  readonly gpus: readonly {
    readonly index: number;
    readonly name: string;
    readonly totalBytes: number;
    readonly usedBytes: number;
  }[];
  readonly running: readonly FleetRunningJob[];
  readonly queue: readonly FleetWaitingJob[];
  /** Notes people and agents left on it (A3.25), oldest first. Read them before placing work there. */
  readonly notes: readonly FleetNoteView[];
}

export interface FleetResourcesView {
  readonly machines: readonly FleetMachineResources[];
  /** Machines on the fleet the caller may not see (their owners', or the server's): counted, never named. */
  readonly withheldMachines: number;
  /** Jobs waiting for whichever machine frees first, among those the caller may see. */
  readonly waitingForAnyMachine: readonly (FleetWaitingJob & { readonly closestMachineId: string | null })[];
  readonly sampledAt: number;
}

export type FleetResourcesAnswer =
  | { readonly kind: 'ok'; readonly view: FleetResourcesView }
  /** The caller may not see that machine (or any). */
  | { readonly kind: 'withheld'; readonly message: string }
  /** There is no such machine (said only to someone who could see it if it existed). */
  | { readonly kind: 'gap'; readonly message: string };

export interface FleetResourcesSource {
  fleetResources(
    request: { readonly session: AgentSession; readonly machineId: string | null },
    signal: AbortSignal,
  ): Promise<FleetResourcesAnswer>;
}

/** A note to write (A3.25): `noteId` null adds one, else it replaces that note's text (the old text is kept). */
export interface FleetNoteWrite {
  readonly session: AgentSession;
  readonly machineId: string;
  readonly noteId: string | null;
  readonly body: string;
  /** The revision the agent read, for an edit: a later edit by someone else refuses it. */
  readonly revision?: number;
}

export type FleetNoteAnswer =
  | { readonly kind: 'ok'; readonly note: { readonly id: string; readonly revision: number; readonly body: string } }
  | { readonly kind: 'withheld'; readonly message: string }
  | { readonly kind: 'gap'; readonly message: string }
  | { readonly kind: 'refused'; readonly message: string };

/** Where an agent's notes go: the same placement object, when it keeps notes. */
export interface FleetNotesSink {
  noteFleetMachine(write: FleetNoteWrite, signal: AbortSignal): Promise<FleetNoteAnswer>;
}

/** The placement port, when it keeps machine notes. */
export function fleetNotesSinkOf(ports: RuntimePorts): FleetNotesSink | null {
  const placement: (PlacementPort & Partial<FleetNotesSink>) | null = ports.placement;
  if (placement === null || typeof placement.noteFleetMachine !== 'function') return null;
  const noteFleetMachine = placement.noteFleetMachine.bind(placement);
  return { noteFleetMachine };
}

/** The placement port, when it can also say where work runs. */
export function fleetSourceOf(ports: RuntimePorts): FleetResourcesSource | null {
  const placement: (PlacementPort & Partial<FleetResourcesSource>) | null = ports.placement;
  if (placement === null || typeof placement.fleetResources !== 'function') return null;
  const fleetResources = placement.fleetResources.bind(placement);
  return { fleetResources };
}
