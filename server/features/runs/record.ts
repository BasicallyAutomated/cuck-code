/**
 * A run as the server keeps it while it lives (in memory, like background test jobs: a restart forgets it, and ends
 * it, since its hosts' leases and sandboxes end with the server), and its view (`Run`, src/api/contract/runs.ts).
 */
import type {
  Run,
  RunArtifact,
  RunEdge,
  RunEvent,
  RunEventKind,
  RunPlacement,
  RunRoleSpec,
  RunRoleState,
  RunState,
  StartRunRequest,
} from '../../../src/api/contract/runs.ts';
import { networkOf } from './spec.ts';
import type { RoleHost } from './types.ts';

const MAX_EVENTS = 200;
/** What a role card shows of its output. */
const TAIL_BYTES = 4 * 1024;
/** What a readiness pattern is matched against. */
const MATCH_BYTES = 64 * 1024;

export interface RoleRecord {
  readonly spec: RunRoleSpec;
  state: RunRoleState;
  placement: RunPlacement;
  machineId: string | null;
  machineName: string;
  address: string | null;
  startedAt: number | null;
  readyAt: number | null;
  endedAt: number | null;
  exitCode: number | null;
  reason: string | null;
  /** The newest output (MATCH_BYTES at most). */
  output: string;
  host: RoleHost | null;
  procId: string | null;
  offset: number;
  ticketId: string | null;
}

export interface ArtifactRecord extends RunArtifact {
  readonly content: string | null;
  readonly truncated: boolean;
}

export interface RunRecord {
  readonly id: string;
  readonly projectId: string;
  readonly userId: string;
  readonly serverAdmin: boolean;
  readonly sourceDir: string | null;
  readonly sessionId: string | null;
  readonly request: StartRunRequest;
  state: RunState;
  readonly createdAt: number;
  endedAt: number | null;
  readonly roles: Map<string, RoleRecord>;
  edges: RunEdge[];
  artifacts: ArtifactRecord[];
  events: RunEvent[];
  /** Aborted by stop or the timeout: `endCause` says which. */
  readonly abort: AbortController;
  endCause: 'stopped' | 'timed_out' | null;
  done: Promise<void>;
}

export function newRunRecord(input: {
  readonly id: string;
  readonly projectId: string;
  readonly userId: string;
  readonly serverAdmin: boolean;
  readonly sourceDir: string | null;
  readonly request: StartRunRequest;
  readonly now: number;
}): RunRecord {
  const roles = new Map<string, RoleRecord>();
  for (const spec of input.request.roles) {
    roles.set(spec.name, {
      spec,
      state: 'waiting',
      placement: spec.machineId === null ? 'hub-sandbox' : spec.level === 'direct' ? 'worker-direct' : 'worker-sandbox',
      machineId: spec.machineId,
      machineName: '',
      address: null,
      startedAt: null,
      readyAt: null,
      endedAt: null,
      exitCode: null,
      reason: null,
      output: '',
      host: null,
      procId: null,
      offset: 0,
      ticketId: null,
    });
  }
  return {
    id: input.id,
    projectId: input.projectId,
    userId: input.userId,
    serverAdmin: input.serverAdmin,
    sourceDir: input.sourceDir,
    sessionId: input.request.sessionId ?? null,
    request: input.request,
    state: 'starting',
    createdAt: input.now,
    endedAt: null,
    roles,
    edges: [],
    artifacts: [],
    events: [],
    abort: new AbortController(),
    endCause: null,
    done: Promise.resolve(),
  };
}

export function addEvent(run: RunRecord, at: number, kind: RunEventKind, role: string | null, text: string): void {
  run.events.push({ at: new Date(at).toISOString(), role, kind, text });
  if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS);
}

export function appendOutput(role: RoleRecord, data: string): void {
  if (data === '') return;
  role.output = (role.output + data).slice(-MATCH_BYTES);
}

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

export function runView(run: RunRecord): Run {
  return {
    id: run.id,
    projectId: run.projectId,
    sessionId: run.sessionId,
    name: run.request.name,
    state: run.state,
    createdAt: new Date(run.createdAt).toISOString(),
    endedAt: iso(run.endedAt),
    timeoutSeconds: run.request.timeoutSeconds,
    network: networkOf(run.request),
    roles: [...run.roles.values()].map((role) => ({
      name: role.spec.name,
      order: role.spec.order,
      placement: role.placement,
      machineId: role.machineId,
      machineName: role.machineName,
      state: role.state,
      address: role.address,
      startedAt: iso(role.startedAt),
      readyAt: iso(role.readyAt),
      endedAt: iso(role.endedAt),
      exitCode: role.exitCode,
      reason: role.reason,
      logTail: role.output.slice(-TAIL_BYTES),
    })),
    edges: run.edges,
    artifacts: run.artifacts.map(({ id, role, path, sizeBytes, reason }) => ({ id, role, path, sizeBytes, reason })),
    events: run.events,
  };
}
