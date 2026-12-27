/**
 * Multi-machine runs (DESIGN.md § Multi-machine test runs, § Phases 4; ledger A4.1, A4.3, A4.4): one run is a set of
 * ROLES (a server and N clients, say), each with a machine, a command, a start order and a readiness check.
 *
 *  - Roles start in ORDER groups (0 first); a group starts only when every role of the group before it is ready.
 *  - A role is READY when its check passes: a line of its output matches, a command exits 0, or at once.
 *  - ADDRESSES: a role with a port is given to the roles started after it as `<ROLE>_ADDR` (`SERVER_ADDR` for a role
 *    named `server`), but only where it is reachable: inside the same sandbox, or between two Direct roles. Until the
 *    run network exists (A4.2) a sandbox reaches nothing outside itself, and the edge says so.
 *  - The run ENDS when every `exit` role has exited (passed when all exited 0), when one fails, when it is stopped,
 *    or at its TIMEOUT. Then each role's ARTIFACTS are read back, and everything is TORN DOWN: every process, every
 *    sandbox the run made, every lease.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { PermissionMode } from './agent-parts.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * How a run's roles reach each other (A4.2), chosen per run:
 *
 *  - `none`: only inside a role's own loopback unit (the run's one sandbox on the server host; one machine's Direct
 *    roles). Nothing crosses between machines.
 *  - `isolated`: every role is alone: each sandbox role in a sandbox of its own with no network, so a role reaches no
 *    other role at all, not even on loopback. Direct roles cannot be isolated (they have their machine's network).
 *  - `run`: a run network joins the roles: the server host's sandbox roles each in a sandbox of their own on the
 *    run's internal network, reaching each other by role name; a Direct role on a worker is reached from there
 *    through a relay that pipes to its LAN address only; Direct roles reach each other on the LAN. Nothing else is
 *    on the run network: no other run, not the host, not the internet.
 *  - `lan` (the default, a run before A4.2): the run's one sandbox on the server host, loopback inside it, and the LAN
 *    between Direct roles on different machines.
 */
export type RunNetworkMode = 'none' | 'isolated' | 'run' | 'lan';

/** How an edge is reached: one loopback, the run network, a relay to another machine, or the LAN. */
export type RunEdgeVia = 'loopback' | 'run-network' | 'relay' | 'lan';

/** How a role is placed: the server host's sandbox, or a paired worker at a level (A3.2). */
export type RunPlacement = 'hub-sandbox' | 'worker-sandbox' | 'worker-direct';

export type RunReadiness =
  | { readonly kind: 'none' }
  /** A regular expression one line of the role's output must match (Direct roles: their output streams). */
  | { readonly kind: 'output'; readonly pattern: string }
  /** A command, run beside the role, that exits 0 once it is ready (any placement). */
  | { readonly kind: 'command'; readonly command: string };

/** `exit`: the role finishes by itself and must exit 0. `teardown`: it runs until the run ends (a server). */
export type RunRoleUntil = 'exit' | 'teardown';

export interface RunRoleSpec {
  /** Lowercase letters, digits and dashes; unique in the run. */
  readonly name: string;
  /** A paired machine, or null for the server host's sandbox. */
  readonly machineId: Id | null;
  /** On a worker: `sandbox` (its runner) or `direct` (its login user). Ignored on the server host (always sandbox). */
  readonly level: 'sandbox' | 'direct';
  /** On a worker: the folder the role runs in (it must be inside one of the worker's `--root` folders). */
  readonly workdir: string | null;
  readonly command: string;
  /** 0 to 9: lower groups start first. */
  readonly order: number;
  readonly readiness: RunReadiness;
  /** The port it listens on (its address is given to later roles), or null. */
  readonly port: number | null;
  readonly until: RunRoleUntil;
  /** Files (relative to the role's folder) read back when the run ends. */
  readonly artifacts: readonly string[];
}

export interface StartRunRequest {
  readonly name: string;
  readonly roles: readonly RunRoleSpec[];
  /** The whole run, starts included: at it everything is torn down. */
  readonly timeoutSeconds: number;
  /** Per role, from its start: not ready by then fails the run. Default 60. */
  readonly readinessSeconds?: number;
  /** The agent session that started it (the tool), or null (a person). */
  readonly sessionId?: Id | null;
  /** How the roles reach each other (A4.2); absent: `lan`. */
  readonly network?: RunNetworkMode;
}

export type RunState = 'starting' | 'running' | 'collecting' | 'passed' | 'failed' | 'timed_out' | 'stopped';

export type RunRoleState = 'waiting' | 'placing' | 'starting' | 'ready' | 'exited' | 'failed' | 'stopped';

export interface RunArtifact {
  readonly id: Id;
  readonly role: string;
  readonly path: string;
  /** null: it could not be read (missing, too big, the machine gone); `reason` says which. */
  readonly sizeBytes: number | null;
  readonly reason: string | null;
}

export interface RunRole {
  readonly name: string;
  readonly order: number;
  readonly placement: RunPlacement;
  readonly machineId: Id | null;
  readonly machineName: string;
  readonly state: RunRoleState;
  /** Where others reach it (`127.0.0.1:7000` inside one sandbox, a LAN address between Direct roles), or null. */
  readonly address: string | null;
  readonly startedAt: IsoTimestamp | null;
  readonly readyAt: IsoTimestamp | null;
  readonly endedAt: IsoTimestamp | null;
  readonly exitCode: number | null;
  /** Why it failed or stopped, in a sentence. */
  readonly reason: string | null;
  /** The end of its output (at most 4 KiB; a sandbox role's arrives when it exits). */
  readonly logTail: string;
}

/** A line of the topology: `consumer` was handed `provider`'s address as `variable` (or could not reach it). */
export interface RunEdge {
  readonly consumer: string;
  readonly provider: string;
  readonly variable: string;
  readonly reachable: boolean;
  /** How it is reached (A4.2); null or absent when it is not. */
  readonly via?: RunEdgeVia | null;
  /** Why it cannot be reached, in a sentence (A4.2); null or absent when it can. */
  readonly why?: string | null;
}

export type RunEventKind =
  | 'placed'
  | 'started'
  | 'ready'
  | 'exited'
  | 'failed'
  | 'timeout'
  | 'stopped'
  | 'collected'
  | 'teardown'
  | 'unreachable';

export interface RunEvent {
  readonly at: IsoTimestamp;
  readonly role: string | null;
  readonly kind: RunEventKind;
  readonly text: string;
}

export interface Run {
  readonly id: Id;
  readonly projectId: Id;
  readonly sessionId: Id | null;
  readonly name: string;
  readonly state: RunState;
  readonly createdAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
  readonly timeoutSeconds: number;
  /** The run's network mode (A4.2); absent on a run from before it: `lan`. */
  readonly network?: RunNetworkMode;
  readonly roles: readonly RunRole[];
  readonly edges: readonly RunEdge[];
  readonly artifacts: readonly RunArtifact[];
  /** The newest 200, oldest first. */
  readonly events: readonly RunEvent[];
}

export interface RunsList {
  /** Newest first. */
  readonly runs: readonly Run[];
}

export interface RunArtifactContent {
  readonly artifact: RunArtifact;
  /** UTF-8 text, at most 256 KiB. */
  readonly content: string;
  readonly truncated: boolean;
}

/**
 * Test matrices (A4.5; DESIGN.md § Harness ideas 12): one matrix run shoots a page of the project in every TARGET
 * (a browser on an operating system) and viewport, each on a machine that reports what the target needs (placement by
 * capability), and compares every shot with the LAST GOOD one of that cell. Retry rules (`MatrixRun.retryRules` says
 * them in words, from the run's own numbers):
 *
 *  - a shot that could not be taken (no browser, the page did not load, the machine went away) is tried again up to
 *    `retries` times, on another machine that fits when there is one;
 *  - a shot over the threshold is taken ONCE more on the same machine: changed only when both differ from the
 *    baseline the same way; when the two shots differ from each other the cell is `flaky`, never a pass;
 *  - a shot under the threshold passes and is never retried.
 *
 * When every cell passed (or is new), its shots become the cells' last good version; a changed cell keeps its old
 * baseline until a person accepts the new shot.
 */
export type MatrixBrowser = 'chromium' | 'firefox' | 'webkit';
export type MatrixOs = 'linux' | 'windows' | 'macos';

export interface MatrixTarget {
  readonly browser: MatrixBrowser;
  /** The operating system it must run on, or null for any. */
  readonly os: MatrixOs | null;
}

export interface MatrixViewport {
  /** Lowercase letters, digits and dashes (`desktop`, `phone`). */
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export interface StartMatrixRequest {
  readonly name: string;
  /** The page: a file of the project (its folder is served at an opaque origin, as a published build). */
  readonly page: { readonly kind: 'file'; readonly path: string };
  readonly targets: readonly MatrixTarget[];
  readonly viewports: readonly MatrixViewport[];
  /** A pixel moved when a channel moved more than this (0–255). Default 24. */
  readonly tolerance?: number;
  /** The shot changed when more than this share of its pixels moved (0–1). Default 0.002. */
  readonly thresholdShare?: number;
  /** Tries after a shot that could not be taken (0–3). Default 2. */
  readonly retries?: number;
  /** Waited after the page loaded, before the shot (0–10000 ms). Default 250. */
  readonly settleMs?: number;
  /**
   * Paired machines that may shoot too (up to 4), each with the project's folder there (inside one of its `--root`
   * folders), like a run's worker role. Each is a Sandbox lease as the person starting it, the project's branch
   * synced into it; a cell that fits the server host is shot there first. Absent: the server host only.
   */
  readonly workers?: readonly { readonly machineId: string; readonly folder: string }[];
}

export type MatrixCellState =
  'waiting' | 'shooting' | 'passed' | 'new' | 'changed' | 'flaky' | 'failed' | 'unplaced' | 'accepted';

export interface MatrixAttempt {
  readonly at: IsoTimestamp;
  readonly machineName: string;
  readonly outcome: 'shot' | 'error' | 'reshot';
  readonly note: string;
}

export interface MatrixCell {
  /** `<browser>-<os>-<viewport>`: the cell's identity across runs (its baseline's key). */
  readonly id: string;
  readonly browser: MatrixBrowser;
  readonly os: MatrixOs | null;
  readonly viewport: MatrixViewport;
  readonly machineId: Id | null;
  readonly machineName: string | null;
  readonly state: MatrixCellState;
  readonly attempts: readonly MatrixAttempt[];
  /** The share of pixels that moved against the baseline, or null (no baseline, no shot). */
  readonly diffShare: number | null;
  readonly changedPixels: number | null;
  /** When the baseline it was compared with was taken, or null. */
  readonly baselineAt: IsoTimestamp | null;
  readonly reason: string | null;
  readonly images: { readonly baseline: boolean; readonly current: boolean; readonly diff: boolean };
}

export type MatrixRunState = 'running' | 'passed' | 'changed' | 'failed';

export interface MatrixRun {
  readonly id: Id;
  readonly projectId: Id;
  readonly name: string;
  readonly page: StartMatrixRequest['page'];
  readonly state: MatrixRunState;
  readonly createdAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
  readonly tolerance: number;
  readonly thresholdShare: number;
  readonly retries: number;
  readonly cells: readonly MatrixCell[];
  /** The retry rules this run follows, in sentences. */
  readonly retryRules: readonly string[];
}

export interface MatrixRunsList {
  /** Newest first. */
  readonly matrices: readonly MatrixRun[];
}

export type MatrixImageKind = 'baseline' | 'current' | 'diff';

export interface MatrixImage {
  readonly kind: MatrixImageKind;
  readonly width: number;
  readonly height: number;
  /** The PNG, base64. */
  readonly pngBase64: string;
}

/** A tool step of a session: where a fork or a replay can start from (A5.13). */
export const CODE_TOOL_EFFECTS = ['edit', 'execute', 'vcs', 'network', 'memory', 'control'] as const;
export type CodeToolEffect = (typeof CODE_TOOL_EFFECTS)[number];

export interface CodeSessionStep {
  readonly turnId: Id;
  /** The turn's place in the session, from 1. */
  readonly turnNumber: number;
  readonly stepIndex: number;
  readonly tool: string;
  /** What the tool does besides reading; null: a read. */
  readonly effect: CodeToolEffect | null;
}

export type CodeLineageKind = 'fork' | 'replay';

/** A session made from another: a fork from a step, or a replay of its recording with another model. */
export interface CodeLineageEntry {
  readonly sessionId: Id;
  readonly sourceSessionId: Id;
  readonly kind: CodeLineageKind;
  readonly title: string;
  readonly fromTurnId: Id | null;
  readonly fromStepIndex: number | null;
  /** The model a replay ran with; null for a fork. */
  readonly modelId: string | null;
  /** How a replay went against its recording; null for a fork. */
  readonly matched: ReplaySummary['matched'] | null;
  readonly createdAt: IsoTimestamp;
}

/** A session's forks and replays: its steps, what it was made from, what was made from it, and the replay models. */
export interface CodeSessionLineage {
  readonly sessionId: Id;
  readonly steps: readonly CodeSessionStep[];
  /** What this session was made from, when it is a fork or a replay. */
  readonly parent: CodeLineageEntry | null;
  readonly children: readonly CodeLineageEntry[];
  readonly models: readonly { readonly id: string; readonly name: string }[];
}

export interface ForkCodeSessionRequest {
  readonly turnId: Id;
  /** Keep this step and the ones before it; null: the whole turn. */
  readonly stepIndex: number | null;
  readonly title?: string;
}

export interface CodeSessionFork {
  readonly sessionId: Id;
  readonly title: string;
  /** The source's mode, held to the forker's own ceiling. */
  readonly mode: PermissionMode;
  readonly lowered: boolean;
  readonly turns: number;
  readonly steps: number;
}

/** A replay's answer: the summary, and the new session its transcript was saved to. */
export interface CodeReplay extends ReplaySummary {
  readonly title: string;
  readonly modelId: string;
  /** Calls with a write effect that were answered from the recording (none was run). */
  readonly writesAnswered: number;
  /** Model steps taken. */
  readonly steps: number;
}

// @gen:types

export const runsApi = defineApi({
  endpoints: {
    listRuns: endpoint.get('/v1/projects/:projectId/runs').returns<RunsList>(),
    startRun: endpoint.post('/v1/projects/:projectId/runs').body<StartRunRequest>().returns<Run>(),
    getRun: endpoint.get('/v1/runs/:runId').returns<Run>(),
    stopRun: endpoint.post('/v1/runs/:runId/stop').returns<Run>(),
    getRunArtifact: endpoint.get('/v1/runs/:runId/artifacts/:artifactId').returns<RunArtifactContent>(),
    listMatrices: endpoint.get('/v1/projects/:projectId/matrices').returns<MatrixRunsList>(),
    startMatrix: endpoint.post('/v1/projects/:projectId/matrices').body<StartMatrixRequest>().returns<MatrixRun>(),
    getMatrix: endpoint.get('/v1/matrices/:matrixId').returns<MatrixRun>(),
    getMatrixImage: endpoint.get('/v1/matrices/:matrixId/cells/:cellId/images/:kind').returns<MatrixImage>(),
    acceptMatrixCell: endpoint.post('/v1/matrices/:matrixId/cells/:cellId/accept').returns<MatrixRun>(),
    getCodeSessionLineage: endpoint.get('/v1/code/sessions/:sessionId/lineage').returns<CodeSessionLineage>(),
    forkCodeSession: endpoint
      .post('/v1/code/sessions/:sessionId/forks')
      .body<ForkCodeSessionRequest>()
      .returns<CodeSessionFork>(),
    replayCodeSession: endpoint.post('/v1/code/replays').body<ReplayRequest>().returns<CodeReplay>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listRuns: (projectId: Id, options?: RequestOptions) => request('listRuns', { path: { projectId } }, options),
    startRun: (projectId: Id, body: StartRunRequest, options?: RequestOptions) =>
      request('startRun', { path: { projectId }, body }, options),
    getRun: (runId: Id, options?: RequestOptions) => request('getRun', { path: { runId } }, options),
    stopRun: (runId: Id, options?: RequestOptions) => request('stopRun', { path: { runId } }, options),
    getRunArtifact: (runId: Id, artifactId: Id, options?: RequestOptions) =>
      request('getRunArtifact', { path: { runId, artifactId } }, options),
    listMatrices: (projectId: Id, options?: RequestOptions) =>
      request('listMatrices', { path: { projectId } }, options),
    startMatrix: (projectId: Id, body: StartMatrixRequest, options?: RequestOptions) =>
      request('startMatrix', { path: { projectId }, body }, options),
    getMatrix: (matrixId: Id, options?: RequestOptions) => request('getMatrix', { path: { matrixId } }, options),
    getMatrixImage: (matrixId: Id, cellId: string, kind: MatrixImageKind, options?: RequestOptions) =>
      request('getMatrixImage', { path: { matrixId, cellId, kind } }, options),
    acceptMatrixCell: (matrixId: Id, cellId: string, options?: RequestOptions) =>
      request('acceptMatrixCell', { path: { matrixId, cellId } }, options),
    getCodeSessionLineage: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionLineage', { path: { sessionId } }, options),
    forkCodeSession: (sessionId: Id, body: ForkCodeSessionRequest, options?: RequestOptions) =>
      request('forkCodeSession', { path: { sessionId }, body }, options),
    replayCodeSession: (body: ReplayRequest, options?: RequestOptions) =>
      request('replayCodeSession', { body }, options),
    // @gen:client
  }),
});

/**
 * Runs from elsewhere (below the multi-machine runs above): sessions an outside engine runs (A4e.4 Claude Code, A4e.9 OpenCode) and replays of a recorded
 * run (A5.13, DESIGN.md § Harness ideas 17). The runtime's ports are `ExternalEnginePort` and
 * `RecordedToolResultPort` (packages/agent-runtime/src/contract/{engines,replays}.ts); the adapters are lane cc42's,
 * replays lane cc46's. Contract only (W3 round 2, lane cc27).
 */
export type ExternalEngineKind = 'claude-code' | 'opencode' | 'codex';

/** What an outside engine's session reports about itself: cost is the engine's own figure, marked as reported. */
export interface ExternalEngineRun {
  readonly sessionId: Id;
  readonly engine: ExternalEngineKind;
  readonly engineVersion: string | null;
  readonly engineSessionId: string | null;
  readonly state: 'starting' | 'running' | 'waiting_on_you' | 'done' | 'stopped' | 'failed';
  readonly reportedCostUsd: number | null;
  readonly startedAt: IsoTimestamp;
  readonly endedAt: IsoTimestamp | null;
}

export type ReplayMatch = 'exact' | 'same-tool' | 'unmatched';

/** Start a fork or a replay of a session from its recorded tool results. */
export interface ReplayRequest {
  readonly sourceSessionId: Id;
  readonly untilTurnId: Id | null;
  readonly untilStepIndex: number | null;
  readonly modelId: string | null;
  readonly prompt: string | null;
  readonly onUnmatched: 'stop' | 'gap';
}

/** How a replay went against its recording. */
export interface ReplaySummary {
  readonly sessionId: Id;
  readonly sourceSessionId: Id;
  readonly matched: { readonly exact: number; readonly sameTool: number; readonly unmatched: number };
  readonly stoppedAt: { readonly turnId: Id; readonly stepIndex: number } | null;
}
