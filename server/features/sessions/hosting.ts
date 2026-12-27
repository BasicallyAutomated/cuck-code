/**
 * What a server-mode session runs on (A2.2, A2.3): the ports of `@cuckcode/agent-runtime`, built per session.
 *
 *  - MODEL: `billedStream` (./../engine/model-port.ts), each call in a row-level-security transaction for the
 *    session's person, so the right pooled account pays and the row lands with the session's context (A2.35).
 *  - TOOL HOST: the project's own (its sandbox), opened only when the turn first needs it and closed with the turn.
 *    Its commands receive the project's secrets by name at the runner's exec boundary, and every result the runtime
 *    sees is scrubbed of them to `[secret:NAME]` (A3.14: `secretEnvFor`, `redactingToolHost`). A session placed on a
 *    worker lease runs on the lease instead (`leaseHost`): the lease's port, its commands given the secrets as they
 *    go to the worker (`workerSecretsToolHost`), under the same `redactingToolHost`.
 *  - TOOL SETS: the server's own folders for the session's person (../tools/index.ts › `serverToolSets`).
 *  - REVIEWER: `auto`'s reviewer over the same billed model, as the `reviewer` role.
 *  - CHECKPOINTS: the tool host's `checkpoint.*` (the one checkpoint store), through ../git/checkpoint-port.ts. The
 *    project host is opened FOR the session, so its checkpoints are hidden refs `refs/cuck/checkpoints/<session>/<n>`
 *    (A2.20): every turn's host and the restore endpoint's (each a new one) see the same checkpoints.
 *  - HARNESS: a second tool host on the project, in its own permission mode, for the harness's own files (plans in
 *    the project data folder's `plans/`, the knowledge in its `knowledge/`) and `/init` (../knowledge/files.ts). A hosting without one
 *    (a test's) runs turns without the project's plans and rules.
 *
 * A test swaps the whole hosting for its own (`setSessionHosting`): a stand-in vendor and an in-memory tool host.
 */
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  inProcessToolHost,
  modelReviewer,
  type AgentSession,
  type CheckpointPort,
  type ContextSection,
  type ModelEvent,
  type ModelPort,
  type ModelRequest,
  REVIEWER_TIMEOUT_MS,
  type ReviewerPort,
  type TestPolicy,
  type ToolHostPort,
  type Turn,
} from '@cuckcode/agent-runtime';
import {
  fileSystemInstructionSource,
  sessionScratch,
  withLayoutInstructions,
  type InstructionSource,
  type TestsToolPort,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { openForCode, workspacesOf } from '../code/workspace.ts';
import { sessionTreeDir } from '../acceptance/host.ts';
import { billedModelPort, purposeOf } from '../engine/model-port.ts';
import { currentLedgerReply } from '../ledger/reply-scope.ts';
import { billedStream, SpendLimitDowngradeError, type BilledRequest, type BillingDeps } from '../accounts/billing.ts';
import { DEFAULT_COMMAND_MODE, ROUTER_FEATURE_KEY } from '../../../src/api/contract/index.ts';
import { LADDER_REVIEW_REASON, LADDER_ROUTER_REASON, WORKER_FIRST_WORD_MS } from '@cuckcode/agent-runtime/subagents';
import { DIFF_REVIEW_REASON } from '@cuckcode/agent-runtime/review';
import { CHECK_FEATURE_KEYS, CHECK_PLANNER_FEATURE_KEY, CLASSIFIER_TIER_REASON } from '@cuckcode/agent-runtime/checks';
import { checkpointPort } from '../git/checkpoint-port.ts';
import type { SecretEnvSource } from '../project-secrets/env.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { redactingToolHost } from '../project-secrets/tool-host.ts';
import { leaseSessionHost } from '../project-secrets/worker-boundary.ts';
import { machineTurnHost } from './on-machine.ts';
import { serverToolSets } from '../tools/index.ts';
import { defaultSessionTests, documentSections, superviseSoon, supervisorModel, turnEnded } from './wiring.ts';
import type { HostProcesses } from '../../../packages/tool-host/src/host/types.ts';
import { moduleRuns, modulesRun } from '../../core/running-modules.ts';
import {
  appDataPathsOf,
  refusedProcesses,
  sandboxChoice,
  sandboxedProcesses,
  sandboxTool,
  type SandboxOptions,
} from './local-sandbox.ts';
import { localEgressOf } from '../sandbox-egress/local-proxy.ts';
import { sessionTreeOf } from './page-network.ts';
import { commandModeFor, effectiveLimitsOf } from './limits.ts';
import { sessionsDb } from './store.ts';
import { turnRecorded } from '../activity-recording/turn.ts';
import { liveTurnsOf } from './live.ts';
import { crewsOf } from './crew.ts';
import { machinesOf } from '../machines/module.ts';
import { reviewerGuidanceFor } from '../settings/module.ts';
import { deploysOf, type LocalDeploys } from '../deploys/local.ts';
import { layoutOf } from '../project-folders/service.ts';
import { hubTreesDirOf } from '../lanes/workspace.ts';
import {
  endSessionFolders,
  foldersOfSession,
  sessionLayoutToolSet,
  type SessionFolders,
} from '../project-folders/wiring.ts';
import { machineRootHost, outsideRoutedPort, scratchKept } from '../project-folders/outside-host.ts';
import { guardedTurnHost } from './co-edit-wiring.ts';
import { editsUnder, noteFolderEdits, notingToolHost, notingToolHostPort } from './folder-edits.ts';
import { createCredentialsToolSet } from '@cuckcode/agent-runtime/tools';
import { credentialAccessFor, credentialProcesses, credentialRedaction } from '../credentials/broker.ts';

/** An opened tool host and, when its commands receive the project's secrets, their source (results scrubbed of it). */
export interface OpenedHost {
  readonly host: ToolHost;
  dispose(): Promise<void>;
  readonly secrets?: SecretEnvSource;
}

/** A turn's tool host that is a port already (a worker lease's, A3.14), with the secrets its results are scrubbed of. */
export interface OpenedPort {
  readonly port: ToolHostPort;
  dispose(): Promise<void>;
  readonly secrets?: SecretEnvSource;
}

export interface SessionHosting {
  /** The model port for `principal`'s sessions. */
  model(principal: Principal): ModelPort;
  /** A tool host on the project, for one turn of `sessionId` (disposed when the turn ends). */
  toolHost(principal: Principal, projectId: string, sessionId: string): Promise<OpenedHost>;
  /**
   * The worker lease the session is placed on, as its turn's tool host (A3.14); null or absent: `toolHost`.
   */
  readonly leaseHost?: (principal: Principal, projectId: string, sessionId: string) => OpenedPort | null;
  /**
   * The SSH machine the session is placed on (./on-machine.ts), as its turn's tool host; null or absent: `toolHost`.
   * Throws when the machine cannot be used now (the turn is refused with the reason, never run here instead).
   */
  readonly machineHost?: (principal: Principal, projectId: string, sessionId: string) => Promise<OpenedPort | null>;
  /** Tool sets beside the registered folders (a test's). */
  readonly extraToolSets?: readonly ToolSet[];
  /** The server's tool sets for `principal`'s sessions (the default hosting's: `serverToolSets`). */
  readonly toolSets?: (principal: Principal) => readonly ToolSet[];
  /** The project's documents as each turn's opening context (A2b.2; ./wiring.ts). */
  readonly documents?: (principal: Principal) => (session: AgentSession) => Promise<readonly ContextSection[]>;
  /** After a turn: the handoff (A2b.2). */
  readonly turnEnded?: (principal: Principal, session: AgentSession, turn: Turn) => Promise<unknown>;
  /** Something happened the supervisor should look at now: a permission prompt, a failed turn (A2b.8). */
  readonly supervise?: (sessionId: string) => void;
  /** The model the supervisor's ladder set for the session's next turn, or null (A2b.8). */
  readonly supervisorModel?: (sessionId: string) => Promise<string | null>;
  /**
   * Main-turn Auto (./main-route.ts): whether a reply asks the Fast router for its ladder entry (the app's hosting:
   * yes). A proof's scripted hosting answers in a fixed order, so it opts in (absent: never routed, `auto` dropped).
   */
  readonly routeMainTurn?: boolean;
  /**
   * The session's background tests (A2.29, ./wiring.ts › `sessionTestsWiring`): its `run_tests` and the verifier a
   * finished task reports from. Absent or null: none, and a turn's `known_unknowns` says no verifier is configured.
   */
  readonly tests?: (principal: Principal, session: AgentSession) => TestsToolPort | null;
  /**
   * The project's instruction files (A2.17), read from its folder without a tool host (so no sandbox starts for them);
   * absent or null: the session has none.
   */
  readonly instructions?: (principal: Principal, projectId: string) => Promise<InstructionSource | null>;
  /**
   * The project's working policy setting (A4g.14: `settings.testPolicy`, speed first or thorough), which the session's
   * opening section states; absent: the default (speed first).
   */
  readonly testPolicy?: (principal: Principal, projectId: string) => Promise<TestPolicy>;
  /** The project's related projects (`settings.relatedProjects`, ids); absent: none. */
  readonly relatedProjects?: (principal: Principal, projectId: string) => Promise<readonly string[]>;
  /**
   * A tool host on the project for the harness's own files and `/init`, never the turn's (its mode is set apart from
   * the session's). `need` is what the caller may do in the project: `read` for a reader's view of the knowledge.
   */
  readonly harnessHost?: (
    principal: Principal,
    projectId: string,
    need: 'read' | 'work',
  ) => Promise<{ readonly host: ToolHost; dispose(): Promise<void> }>;
  /**
   * The session's project folder on its turn's host (A1.21–A1.23, ../project-folders/wiring.ts): the turn's port
   * wrapped in the folder gate (a write outside needs the project's setting or a grant AND a stated reason, shown and
   * logged; commands get TMPDIR at the session's scratch; strays watched), `opened` being the lease's or the project's
   * host. Absent, or answering it unchanged: the port as it is.
   */
  readonly folders?: (
    principal: Principal,
    projectId: string,
    sessionId: string,
    opened: OpenedHost | OpenedPort,
  ) => Promise<OpenedHost | OpenedPort>;
  /** The session closed (A1.23): its own scratch folder goes. */
  readonly sessionClosed?: (principal: Principal, projectId: string, sessionId: string) => Promise<void>;
}

/**
 * What the billed call adds from the runtime's request (A2.39, A2.17): the model a ladder entry or a person picked and
 * its effort, and the role of the ladder's own calls (the router bills as `fast`, a review as `reviewer`). The engine's
 * port builds the rest; it forwards neither the model nor the effort itself.
 */
export function pinnedRequest(
  request: ModelRequest,
  billed: BilledRequest,
  parentChose: ParentChose = NO_PARENT_CHOICE,
  named: ParentNamed = NO_PARENT_NAMED,
): BilledRequest {
  const effort = (request as ModelRequest & { readonly effort?: BilledRequest['effort'] | null }).effort ?? null;
  const reason = request.tier?.reason ?? null;
  const helper = helperOnPick(request, billed, parentChose);
  return {
    ...billed,
    ...(request.modelId === null ? {} : { model: request.modelId }),
    ...(personPicked(request, billed) ? { personPicked: true } : {}),
    ...(parentNamed(request, billed, named) ? { parentNamed: true } : {}),
    ...(personsWord(request, billed) ? { personsWord: true } : {}),
    ...(effort === null ? {} : { effort }),
    // A helper of a reply pinned to a pick runs on that pick and walks no chain (`helperOnPick`).
    ...(helper === null ? {} : { model: helper, personPicked: true }),
    // The ladder router's calls go on the ledger under their own feature (the Spending tab's Router; a router limit).
    ...(reason === LADDER_ROUTER_REASON ? { role: 'fast' as const, featureKey: ROUTER_FEATURE_KEY } : {}),
    // The reviewers are helpers: on a server of the person's own they get its helper slot and its brief-thinking
    // default (the local gateway's `x-cuck-role`), never the coder's slot and long thinking. The diff reviewer at a
    // turn's end lacked it (2026-11-29: a local Qwen's end-of-turn review re-read a 23k-token prompt with no cache and
    // thought 11k tokens while the reply said "waiting for the model").
    ...(reason === LADDER_REVIEW_REASON || reason === DIFF_REVIEW_REASON ? { role: 'reviewer' as const } : {}),
    // A2b.16: a check's calls go on the ledger under its own feature key, so the Checks panel shows its spend.
    ...(request.ledger.kind === 'reviewerCheck' ? { featureKey: CHECK_FEATURE_KEYS.reviewer } : {}),
    ...(reason === null ? {} : checkFeatureOf(reason)),
    ...sessionAccountsOf(request),
  };
}

/**
 * The chat's own API account per platform (./account-picks.ts, on the reply's ledger scope: ./reply-ledger.ts) for a
 * call of the reply's session, its helpers' included: the billing router pays that platform's models with them alone.
 */
function sessionAccountsOf(request: ModelRequest): Pick<BilledRequest, 'vendorAccounts'> {
  const reply = currentLedgerReply();
  const picks = reply?.accountPicks;
  if (reply === null || picks === undefined || Object.keys(picks).length === 0) return {};
  const ledger = request.ledger;
  return 'sessionId' in ledger && ledger.sessionId === reply.sessionId ? { vendorAccounts: picks } : {};
}

/**
 * Whether a call is one of the reply's OWN model calls on the person's pick (2026-11-25): the reply's coder steps (continuations after an
 * output-limit cut and a resume included) and a subagent that inherits the main model, in the reply's session, on the
 * model the reply is pinned to (../ledger/reply-scope.ts › `pinnedModelId`). Never a helper: the ladder's router and
 * review, a check, the decision model, a summary or compaction, a reviewer; those keep their chains.
 */
export function personPicked(request: ModelRequest, billed: BilledRequest): boolean {
  const reply = currentLedgerReply();
  const pinned = reply?.pinnedModelId ?? null;
  if (reply === null || pinned === null || request.modelId !== pinned) return false;
  const ledger = request.ledger;
  if ((ledger.kind !== 'session' && ledger.kind !== 'subagent') || ledger.sessionId !== reply.sessionId) return false;
  return billed.role === 'coder' && purposeOf(request) === null;
}

/**
 * Whether a call answers the person's own message or Retry (their word: an account held for billing is tried once
 * all the same, ../accounts/billing.ts › `personsWord`): the reply's own coder calls in its session, on a pick or on
 * Auto. Never a helper (a router, a review, a check, a summary, a reviewer).
 */
export function personsWord(request: ModelRequest, billed: BilledRequest): boolean {
  const reply = currentLedgerReply();
  if (reply === null) return false;
  const ledger = request.ledger;
  if ((ledger.kind !== 'session' && ledger.kind !== 'subagent') || ledger.sessionId !== reply.sessionId) return false;
  return billed.role === 'coder' && purposeOf(request) === null;
}

/**
 * A HELPER of a reply pinned to the person's pick (the reviewer, a compaction summary, the diff reviewer, a check, a
 * subagent on another tier or model): the pick, so the whole reply runs on the one working model (2026-11-27:
 *). Null for
 * the reply's own calls (already its pick: `personPicked`), a call of another session, Auto and no pick: those keep
 * their chains. Null too for a worker whose model its PARENT chose (`parentChose`: named, or escalated to; parent by
 * request): moving it onto the pick made every named worker run as the parent, and fail where the
 * pick has no account to call it with (found 2026-11-28: a Claude Code parent's Qwen worker ran as Claude Sonnet). The helper keeps its role (its ledger row, and a local server's cache slot of its own) and its own
 * effort: a helper's verdict has a tight output cap that the agent's effort could spend on reasoning.
 */
export function helperOnPick(
  request: ModelRequest,
  billed: BilledRequest,
  parentChose: ParentChose = NO_PARENT_CHOICE,
): string | null {
  const reply = currentLedgerReply();
  const pinned = reply?.pinnedModelId ?? null;
  if (reply === null || pinned === null || personPicked(request, billed)) return null;
  const ledger = request.ledger;
  if (!('sessionId' in ledger) || ledger.sessionId !== reply.sessionId) return null;
  if (ledger.kind === 'subagent' && parentChose(ledger.subagentId)) return null;
  return pinned;
}

/**
 * Whether a call is a worker's own step on the model its PARENT named for it (`named`: ./crew.ts ›
 * `SessionCrews.parentNamed`): then only that model may answer (../accounts/billing.ts › `parentNamed`), never the
 * chain's next model in its tier. Reported 2026-12-14 (one room): four workers started on Qwen4 35B-A3B reported
 * Claude Sonnet mid-run, again on a re-dispatch: each step's Qwen call failed, and the chain's Sonnet answered,
 * silently. Never a helper (its summary, a check) and never the person's pick (already held to it).
 */
export function parentNamed(request: ModelRequest, billed: BilledRequest, named: ParentNamed): boolean {
  const ledger = request.ledger;
  if (ledger.kind !== 'subagent' || request.modelId === null || personPicked(request, billed)) return false;
  return billed.role === 'coder' && purposeOf(request) === null && named(ledger.subagentId, request.modelId);
}

/** Whether `modelId` is the model a subagent's parent named for it (./crew.ts › `SessionCrews.parentNamed`). */
export type ParentNamed = (subagentId: string, modelId: string) => boolean;
const NO_PARENT_NAMED: ParentNamed = () => false;

/** Whether a subagent's model is its parent's choice (./crew.ts › `SessionCrews.parentChose`). */
export type ParentChose = (subagentId: string) => boolean;
const NO_PARENT_CHOICE: ParentChose = () => false;

/** The ledger feature key of a check's call, by the reason its request gives (none: the agent's own key). */
function checkFeatureOf(reason: string): { readonly featureKey?: string } {
  if (reason === LADDER_REVIEW_REASON) return { featureKey: CHECK_FEATURE_KEYS.ladderReview };
  if (reason === CLASSIFIER_TIER_REASON) return { featureKey: CHECK_PLANNER_FEATURE_KEY };
  return {};
}

/**
 * What a turn's calls may bill differently (an assistant chat's, ../chat/agent.ts): its ledger feature, and the app's
 * own pools only (`noProject`: a chat belongs to no project, so the call names none, as a plain chat reply did);
 * `providerFor` is a proof's stand-in vendor and `firstWordMs` a proof's shorter first-word bound (never set by the app).
 */
export interface ModelPortBilling {
  readonly featureKey?: string;
  readonly noProject?: boolean;
  readonly providerFor?: BillingDeps['providerFor'];
  readonly firstWordMs?: number;
}

/** Runs each model call inside its own tenant transaction, relaying the events out of it. */
export function tenantModelPort(
  services: AppServices,
  principal: Principal,
  billing: ModelPortBilling = {},
): ModelPort {
  const actor = actorOf(principal);
  return {
    async *stream(request: ModelRequest) {
      const queue: (ModelEvent | { readonly failed: unknown } | null)[] = [];
      let wake: (() => void) | null = null;
      const push = (item: ModelEvent | { readonly failed: unknown } | null): void => {
        queue.push(item);
        wake?.();
      };
      // SQLite has ONE connection: the call is NOT held in a transaction, or every other request of the app would
      // wait on the connection for as long as the model streams.
      const db = services.db;
      const work = (async () => {
        const port = billedModelPort({
          billing: {
            env: { db, key: sealingKey(services), now: services.now },
            actor,
            ...(billing.providerFor === undefined ? {} : { providerFor: billing.providerFor }),
          },
          ...(billing.featureKey === undefined ? {} : { featureKey: billing.featureKey }),
          stream: (deps, billed) =>
            billedStream(deps, {
              ...pinnedRequest(
                request,
                billed,
                (subagentId) => crewsOf(services).parentChose(subagentId),
                (subagentId, modelId) => crewsOf(services).parentNamed(subagentId, modelId),
              ),
              ...(billing.noProject === true ? { projectId: null } : {}),
              // A call that never starts answering ends at the bound a worker's has (issues 2026-12-15
              // person-chat-no-first-word-timeout: a person's chat on the local Qwen hung ~15 min with no word).
              firstWordMs: billing.firstWordMs ?? WORKER_FIRST_WORD_MS,
            }),
          // An app without the governance module has no AI policy or blocks to load (local mode until L.7).
          ...(moduleRuns(services, 'governance') ? {} : { governance: null }),
        });
        for await (const event of port.stream(request)) push(event);
      })().then(
        () => {
          push(null);
        },
        (error: unknown) => {
          push({ failed: error });
        },
      );
      for (;;) {
        while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
        const item = queue.shift() ?? null;
        if (item === null) break;
        if ('failed' in item) throw item.failed;
        yield item;
      }
      await work;
    },
  };
}

export function defaultHosting(services: AppServices): SessionHosting {
  return localHosting(services);
}

/**
 * Local mode's hosting (L.4): the same model and project host as the server's, on the person's own machine. The
 * agent's commands run in the local sandbox unless LOCAL_SANDBOX is off (./local-sandbox.ts). The pieces that read
 * another module's tables are wired only while that module runs here (its port line, L.5–L.8, turns it on): the
 * server's tool sets, the project documents and the handoff, the supervisor and the background tests. The project's
 * secrets are not passed (local execution runs with the person's own environment).
 */
function localHosting(services: AppServices): SessionHosting {
  const server = serverHosting(services);
  const runs = (ids: readonly string[]): boolean => modulesRun(services, ids);
  // L.4/L.9: the deploy desk reaches this app's sessions (which run is open, where a notice goes), once per app.
  const deploys = runs(['deploys']) ? attachedDeploys(services) : null;
  const folders = runs(['project-folders']);
  return {
    model: (principal) => server.model(principal),
    routeMainTurn: true,
    toolHost: (principal, projectId, sessionId) => localProjectHost(services, principal, projectId, 'work', sessionId),
    // A session placed on an SSH machine (./on-machine.ts) runs its tools there, never here: without this the local
    // engine ignored the placement and ran the turn's tools in the project's own folder (found by the SSH machine walk).
    ...(server.machineHost === undefined ? {} : { machineHost: server.machineHost }),
    harnessHost: (principal, projectId, need) => localProjectHost(services, principal, projectId, need),
    // A1.21–A1.23 while the project-folders module runs here (its tables hold the gate's records).
    ...(folders
      ? {
          folders: (principal: Principal, projectId: string, sessionId: string, opened: OpenedHost | OpenedPort) =>
            gatedTurnHost(services, principal, projectId, sessionId, opened),
          sessionClosed: (principal: Principal, projectId: string, sessionId: string) =>
            closeSessionFolders(services, principal, projectId, sessionId),
        }
      : {}),
    // A1.21: every agent is told the layout in its instructions (the project's own files still win).
    async instructions(principal, projectId) {
      const project = await openProject(services, principal, projectId, 'read');
      const source = fileSystemInstructionSource(await NodeFs.create(project.dir));
      return folders ? withLayoutInstructions(source, layoutOf(services), project.dir) : source;
    },
    ...(server.testPolicy === undefined ? {} : { testPolicy: server.testPolicy }),
    // The projects this one is linked to (settings.relatedProjects), named in every reply's opening; local and server.
    async relatedProjects(principal, projectId) {
      return (await openProject(services, principal, projectId, 'read')).settings.relatedProjects;
    },
    // The layout tools (get_project_layout, declare_outside_write) and the deploy tools, beside the server's own.
    toolSets: (principal) => [
      ...(runs(SERVER_TOOL_SET_MODULES) && server.toolSets !== undefined ? server.toolSets(principal) : []),
      ...(folders
        ? [sessionLayoutToolSet((session) => folderStateOf(services, principal, session.projectId, session.id))]
        : []),
      ...(deploys === null ? [] : [deploys.toolset()].filter((set): set is ToolSet => set !== null)),
      // Credentials by name (../credentials/broker.ts): lent unchanged to Claude Code runs (./engine-run-tools.ts).
      ...(runs(['credentials']) ? [createCredentialsToolSet(credentialAccessFor(services, principal))] : []),
    ],
    ...(runs(['memory', 'memory-documents']) && server.documents !== undefined ? { documents: server.documents } : {}),
    ...localTurnEnded(services, runs(['memory', 'memory-documents']) ? server.turnEnded : undefined),
    ...(runs(['supervisor']) && server.supervise !== undefined ? { supervise: server.supervise } : {}),
    ...(runs(['supervisor']) && server.supervisorModel !== undefined
      ? { supervisorModel: server.supervisorModel }
      : {}),
    ...(runs(['fleet']) && server.tests !== undefined ? { tests: server.tests } : {}),
  };
}

/**
 * Local mode's turn-end edge: the handoff (when the documents run) and, when activity recording runs, the turn's
 * insights and its end as an attention item (P.15, L.21; ../activity-recording/turn.ts).
 */
function localTurnEnded(
  services: AppServices,
  handoff: SessionHosting['turnEnded'],
): Pick<SessionHosting, 'turnEnded'> {
  if (!moduleRuns(services, 'activity-recording')) return handoff === undefined ? {} : { turnEnded: handoff };
  return {
    turnEnded: async (principal, session, turn) => {
      await turnRecorded(services, session, turn);
      return handoff?.(principal, session, turn);
    },
  };
}

/** The modules `serverToolSets` reads (../tools/index.ts): secrets, imports, runs, matrices, gaps, questions, documents. */
const SERVER_TOOL_SET_MODULES: readonly string[] = [
  'project-secrets',
  'imports',
  'runs',
  'capability-gaps',
  'attention',
  'memory-documents',
];

/** A local project host: as `projectHost`, with the session's commands in the local sandbox (./local-sandbox.ts). */
async function localProjectHost(
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
  sessionId?: string,
): Promise<OpenedHost> {
  const project = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, need),
  );
  const identity = { name: principal.displayName || principal.email, email: principal.email };
  // The session's mode (./limits.ts; a subagent takes its parent's): `free` runs its commands with no sandbox, an admin's
  // turn only (accounts phase 5: anyone else's runs in the default sandbox, `commandModeFor`).
  const limits =
    sessionId === undefined
      ? null
      : await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
          effectiveLimitsOf(db, sessionId),
        ).catch(() => null);
  const mode = commandModeFor(principal, limits?.commands ?? DEFAULT_COMMAND_MODE);
  const choice = await sandboxChoice(mode === 'free' ? 'off' : services.config.LOCAL_SANDBOX);
  if (choice.kind === 'direct' && choice.reason === 'unavailable') warnNoSandbox(services);
  // Accounts phase 5: no sandbox here (off, or none can be made), and the person is not an admin: none of their
  // commands runs, each is refused naming why (never directly on this machine).
  const refused = choice.kind === 'direct' && !isServerAdmin(principal);
  // This machine's egress proxy for the project (../sandbox-egress/local-proxy.ts): the agent's browser sends a page's
  // requests there in every mode, and a sandbox without the internet runs its commands behind it when the project's
  // network is on. A session's own run folder holds the browser's session socket.
  const egress = localEgressOf(services);
  const place = egress === null ? null : await egress.ensure(project);
  // The run folder is the session TREE's (its top session's): a subagent's browser runs in this same sandbox.
  const runDir =
    egress === null || sessionId === undefined
      ? null
      : await egress.sessionDir(
          (
            await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
              sessionTreeOf(db, sessionId),
            )
          ).rootId,
        );
  // A session's commands may receive the person's credentials (a one-time ticket redeemed as the child's environment,
  // ../credentials/broker.ts), outside the sandbox's wrapper so the values reach the sandboxed command; every result
  // the turn sees is scrubbed of all of them. The harness's host (no session) gets neither.
  const credentials = sessionId !== undefined && moduleRuns(services, 'credentials');
  // A command GIVEN a credential never has the network (docs/architecture/credentials.md): a command cannot be
  // host-limited, so it runs in the sandbox without the network and not behind the project's proxy, whatever the
  // session's mode gives its other commands (`sandbox-net`, the default, or `free`). Only a machine that makes no
  // sandbox (LOCAL_SANDBOX=off, no bubblewrap) runs it as the session's other commands.
  const credentialChoice = credentials && mode === 'free' ? await sandboxChoice(services.config.LOCAL_SANDBOX) : choice;
  const local =
    choice.kind === 'sandboxed' || credentialChoice.kind === 'sandboxed'
      ? await sessionSandboxPaths(services, project.id)
      : null;
  const sandboxOptions: SandboxOptions = {
    network: mode === 'sandbox-net',
    hide: appDataPaths(services),
    ...(local === null ? {} : { packageStore: local.packageStore }),
    ...(place === null
      ? {}
      : {
          egress: {
            dir: place.dir,
            socket: place.socket,
            relay: place.relay,
            proxyCommands: place.open && place.networkOn && mode === 'sandbox',
          },
        }),
    writable: [...(runDir === null ? [] : [runDir]), ...(local === null ? [] : [local.trees])],
  };
  const noNetwork: SandboxOptions = {
    ...sandboxOptions,
    network: false,
    ...(sandboxOptions.egress === undefined ? {} : { egress: { ...sandboxOptions.egress, proxyCommands: false } }),
  };
  // A session's own lane (../sessions/own-lane.ts): its files, commands and sandbox are its worktree's.
  const dir = sessionId === undefined ? project.dir : await sessionTreeDir(services, project, sessionId);
  const sandboxed = (inner: HostProcesses): HostProcesses =>
    choice.kind === 'sandboxed'
      ? sandboxedProcesses(inner, choice.tool, dir, sandboxOptions)
      : refused
        ? refusedProcesses(inner)
        : inner;
  const credentialed = (inner: HostProcesses): HostProcesses =>
    credentialChoice.kind === 'sandboxed'
      ? sandboxedProcesses(inner, credentialChoice.tool, dir, noNetwork)
      : sandboxed(inner);
  const host = await workspacesOf(services).host(project, identity, {
    ...(dir === project.dir ? {} : { root: dir }),
    ...(sessionId === undefined ? {} : { checkpointSession: sessionId }),
    ...(credentials
      ? {
          processes: (inner: HostProcesses) =>
            credentialProcesses(services, project.id, sandboxed(inner), credentialed(inner)),
        }
      : choice.kind === 'sandboxed' || refused
        ? { processes: sandboxed }
        : {}),
  });
  return {
    host,
    dispose: () => host.dispose(),
    ...(credentials ? { secrets: credentialRedaction(services, principal) } : {}),
  };
}

/**
 * This app's own data, hidden in a session's sandbox (./local-sandbox.ts `hide`): the database's folder (the app
 * folder: the database, its secret key, the vault), the projects and worktrees roots (every other project; the
 * session's own is bound back) and the storage folder. Relative settings resolve from the working directory, as the
 * app's own do.
 */
export function appDataPaths(services: AppServices): string[] {
  return appDataPathsOf(services.config);
}

/** pnpm's store for the sessions' installs: `pnpm-store` beside WORKTREES_ROOT, on the same local disk as the trees. */
export const packageStoreOf = (config: Pick<AppServices['config'], 'WORKTREES_ROOT'>): string =>
  join(dirname(resolve(config.WORKTREES_ROOT)), 'pnpm-store');

/**
 * What a session's sandbox may write beyond its own folder (2026-12-02: agent trees and installs on local disk,
 * not on the projects share): its project's trees folder, `<WORKTREES_ROOT>/<projectId>` (where `create_worktree`
 * makes a tree; the rest of WORKTREES_ROOT, every other project's trees, stays hidden), and the local pnpm store. Both
 * are made here when missing: the sandbox binds only folders that exist.
 */
export async function sessionSandboxPaths(
  services: Pick<AppServices, 'config'>,
  projectId: string,
): Promise<{ readonly trees: string; readonly packageStore: string }> {
  const trees = hubTreesDirOf(services.config.WORKTREES_ROOT, projectId);
  const packageStore = packageStoreOf(services.config);
  // One that cannot be made (a read-only disk) is only not bound: the session still runs.
  await Promise.all([trees, packageStore].map((dir) => mkdir(dir, { recursive: true }).catch(() => undefined)));
  return { trees, packageStore };
}

/** The project as `principal` may open it (its folder: the default or its own setting). */
const openProject = (services: AppServices, principal: Principal, projectId: string, need: 'read' | 'work') =>
  withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, need),
  );

/**
 * Whether a session's own commands run confined to its project folder (the reviewer's `context.confined`): its mode
 * is not Free, this machine makes the sandbox, and the session is not placed on another machine or a worker's lease.
 */
export async function sessionConfined(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<boolean> {
  if (services.config.LOCAL_SANDBOX === 'off' || (await sandboxTool()) === null) return false;
  if (onWorkerLease(services, principal, sessionId)) return false;
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return withTenant(services.db, tenant, async (db) => {
    const row = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select('runs_on')
      .where('id', '=', sessionId)
      .executeTakeFirst();
    if (row?.runs_on !== null) return false;
    return commandModeFor(principal, (await effectiveLimitsOf(db, sessionId)).commands) !== 'free';
  });
}

/** Whether a session runs on a worker lease (its tools act on the worker's checkout, not the hub's folder). */
export function onWorkerLease(services: AppServices, principal: Principal, sessionId: string): boolean {
  return machinesOf(services)?.hostOfSession(sessionId, principal.userId) !== undefined;
}

/** The worker lease a session runs on, with the paths its host announced (A3.14), or null. */
function leaseOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): { readonly root: string; readonly machineId: string; readonly windows: boolean } | null {
  const leased = machinesOf(services)?.hostOfSession(sessionId, principal.userId);
  if (leased === undefined) return null;
  return {
    root: leased.lease.root,
    machineId: leased.lease.machineId,
    windows: leased.hello.host.platform === 'win32',
  };
}

/**
 * A session's folder state (its gate, layout tools, declared reasons) on the host it runs on: a worker lease's paths
 * and machine when it is on one, else this machine's disk (real paths, the home and temp watch).
 */
async function folderStateOf(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): Promise<SessionFolders> {
  const project = await openProject(services, principal, projectId, 'read');
  const lease = leaseOf(services, principal, sessionId);
  return foldersOfSession(services, {
    userId: principal.userId,
    projectId: project.id,
    sessionId,
    // The folder the session works in: its own lane's worktree when it has one.
    projectDir: lease === null ? await sessionTreeDir(services, project, sessionId) : project.dir,
    ...(lease === null
      ? {}
      : {
          host: { root: lease.root, projectFolder: lease.root, windows: lease.windows },
          onHubDisk: false,
          machine: lease.machineId,
        }),
  });
}

/**
 * The turn's port, gated by the session's project folder. On this machine's own disk (local mode), the port is also
 * routed so a file call naming an absolute path outside the project reaches the machine (../project-folders/
 * outside-host.ts): the gate above it decides whether such a write may happen at all.
 */
async function gatedTurnHost(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
  opened: OpenedHost | OpenedPort,
): Promise<OpenedPort> {
  const folders = await folderStateOf(services, principal, projectId, sessionId);
  const inner = 'port' in opened ? opened.port : inProcessToolHost(opened.host);
  const onDisk = !('port' in opened) && process.platform !== 'win32';
  const machine = onDisk ? machineRootHost() : null;
  const project = onDisk ? await openProject(services, principal, projectId, 'read') : null;
  // The folder the session works in: its own lane's worktree when it has one (an absolute path into it is inside).
  const dir = project === null ? null : await sessionTreeDir(services, project, sessionId);
  const kept = dir === null ? inner : scratchKept(inner, dir, sessionScratch(folders.layout, sessionId));
  const routed = machine === null || dir === null ? kept : outsideRoutedPort(kept, machine.port, dir);
  return {
    port: folders.wrap(routed),
    async dispose() {
      await machine?.dispose();
      await opened.dispose();
    },
    ...(opened.secrets === undefined ? {} : { secrets: opened.secrets }),
  };
}

/** A1.23: the closed session's own scratch folder goes (and nothing of any other session's). */
async function closeSessionFolders(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): Promise<void> {
  const project = await openProject(services, principal, projectId, 'read');
  await endSessionFolders(services, await sessionTreeDir(services, project, sessionId), sessionId);
}

const deskAttached = new WeakSet<AppServices>();

/**
 * L.4/L.9: this app's deploy desk, with its session port attached once: a session's open run is its live turn, and
 * a notice is text in that turn's reply (a notice for a session with no turn running is logged; the desk posts the
 * hand-over and the outcome while the asking turn waits on them).
 */
function attachedDeploys(services: AppServices): LocalDeploys {
  const deploys = deploysOf(services);
  if (!deskAttached.has(services)) {
    deskAttached.add(services);
    const live = liveTurnsOf(services);
    deploys.attach({
      runOf: (sessionId) => live.running(sessionId),
      notice(sessionId, text) {
        const runKey = live.running(sessionId);
        if (runKey === null) {
          services.log.info({ sessionId }, `deploys: ${text}`);
          return Promise.resolve();
        }
        live.emit(runKey, { type: 'text.delta', turnId: runKey, text: `\n\n${text}\n` });
        return Promise.resolve();
      },
    });
  }
  return deploys;
}

const warned = new WeakSet<AppServices>();
function warnNoSandbox(services: AppServices): void {
  if (warned.has(services)) return;
  warned.add(services);
  services.log.warn(
    "sessions: this machine cannot make the agent's command sandbox (no bubblewrap, or no user namespaces): commands run directly",
  );
}

function serverHosting(services: AppServices): SessionHosting {
  return {
    model: (principal) => tenantModelPort(services, principal),
    toolHost: (principal, projectId, sessionId) => projectHost(services, principal, projectId, 'work', sessionId),
    leaseHost: (principal, projectId, sessionId) => leaseSessionHost(services, principal, projectId, sessionId),
    machineHost: (principal, projectId, sessionId) => machineTurnHost(services, principal, projectId, sessionId),
    toolSets: (principal) => serverToolSets(services, principal),
    documents: (principal) => documentSections(services, principal),
    turnEnded: (principal, session, turn) => turnEnded(services, principal, session, turn),
    supervise: (sessionId) => {
      superviseSoon(services, sessionId);
    },
    supervisorModel: (sessionId) => supervisorModel(services, sessionId),
    tests: (principal, session) => defaultSessionTests(services, principal, session),
    harnessHost: (principal, projectId, need) => projectHost(services, principal, projectId, need),
    // A1.21–A1.23 on a worker lease: the gate over the lease's port with the worker's own paths (its strays are
    // recorded with its machine). The server's own sandbox mounts only the project folder: nothing to gate there.
    folders: (principal, projectId, sessionId, opened) =>
      moduleRuns(services, 'project-folders') && 'port' in opened && leaseOf(services, principal, sessionId) !== null
        ? gatedTurnHost(services, principal, projectId, sessionId, opened)
        : Promise.resolve(opened),
    sessionClosed: (principal, projectId, sessionId) => closeSessionFolders(services, principal, projectId, sessionId),
    async instructions(principal, projectId) {
      const project = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        (db) => openForCode(db, services, principal, projectId, 'read'),
      );
      return fileSystemInstructionSource(await NodeFs.create(project.dir));
    },
    async testPolicy(principal, projectId) {
      const project = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        (db) => openForCode(db, services, principal, projectId, 'read'),
      );
      return project.settings.testPolicy;
    },
  };
}

/**
 * A fresh tool host on the project (its own permission mode) for what `principal` may do there. Opened FOR a session
 * (`sessionId`), its checkpoints are that session's hidden refs and its commands receive the project's secrets as
 * `principal` may use them (resolved per command, never here); the harness's host is opened for no session and gets
 * none.
 */
async function projectHost(
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
  sessionId?: string,
): Promise<OpenedHost> {
  const project = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    openForCode(db, services, principal, projectId, need),
  );
  const identity = { name: principal.displayName || principal.email, email: principal.email };
  if (sessionId === undefined) {
    const host = await workspacesOf(services).host(project, identity);
    return { host, dispose: () => host.dispose() };
  }
  const secrets = secretEnvFor(services, principal, project.id);
  // A session's own lane (../sessions/own-lane.ts): its files and commands are its worktree's.
  const dir = await sessionTreeDir(services, project, sessionId);
  const host = await workspacesOf(services).host(project, identity, {
    checkpointSession: sessionId,
    secrets,
    ...(dir === project.dir ? {} : { root: dir }),
  });
  return { host, dispose: () => host.dispose(), secrets };
}

const overrides = new WeakMap<AppServices, SessionHosting>();

/** Tests: run sessions on these ports instead (a stand-in vendor, a memory tool host). */
export function setSessionHosting(services: AppServices, hosting: SessionHosting | null): void {
  if (hosting === null) overrides.delete(services);
  else overrides.set(services, hosting);
}

export const hostingOf = (services: AppServices): SessionHosting => overrides.get(services) ?? defaultHosting(services);

/** Whether `services`' sessions call models through the person's accounts: the app's own hosting (a proof's is scripted). */
export const callsThroughAccounts = (services: AppServices): boolean => !overrides.has(services);

/**
 * The tool host of one turn of `sessionId`: the worker lease it is placed on (A3.14), else the SSH machine it is placed
 * on (./on-machine.ts), else the project's own host. `modelOf`: the model the turn runs on, read at each write, so a
 * file's last writer keeps it (./folder-edits.ts › writerOf).
 */
export async function turnHost(
  services: AppServices,
  hosting: SessionHosting,
  principal: Principal,
  projectId: string,
  sessionId: string,
  modelOf: () => string | null = () => null,
): Promise<OpenedHost | OpenedPort> {
  const placed =
    hosting.leaseHost?.(principal, projectId, sessionId) ??
    (await hosting.machineHost?.(principal, projectId, sessionId)) ??
    null;
  // On this machine, every file the turn writes is noted, so two chats in one folder hear of each other's edits
  // (./folder-edits.ts).
  const raw =
    placed ??
    (await notingFolderEdits(
      services,
      principal,
      projectId,
      sessionId,
      await hosting.toolHost(principal, projectId, sessionId),
      modelOf,
    ));
  // A4g.9: while a file is shared, a direct write or commit of it is refused (its shared copy is the only way).
  const opened = guardedTurnHost(services, projectId, raw, sessionId);
  // A1.21–A1.23: the session's project folder gate over whichever host the turn got.
  if (hosting.folders === undefined) return opened;
  return hosting.folders(principal, projectId, sessionId, opened).catch(async (error: unknown) => {
    await opened.dispose();
    throw error;
  });
}

/** `opened`, noting the files its writes change in the tree the session works in (best effort: else as it was). */
async function notingFolderEdits(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
  opened: OpenedHost | OpenedPort,
  modelOf: () => string | null,
): Promise<OpenedHost | OpenedPort> {
  try {
    const project = await openProject(services, principal, projectId, 'read');
    const root = await sessionTreeDir(services, project, sessionId);
    const row = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
      sessionsDb(db).selectFrom('agent_sessions').select('title').where('id', '=', sessionId).executeTakeFirst(),
    );
    const session = { id: sessionId, title: row?.title ?? '' };
    const note = (paths: readonly string[]): void => {
      noteFolderEdits(services, projectId, { ...session, modelId: modelOf() }, editsUnder(root, paths));
    };
    if ('port' in opened) return { ...opened, port: notingToolHostPort(opened.port, note) };
    return { ...opened, host: notingToolHost(opened.host, note) };
  } catch {
    return opened;
  }
}

/** A tool host opened on first use and closed by `close()`. Its mode follows the session's. */
export function lazyToolHost(
  open: () => Promise<OpenedHost | OpenedPort>,
  sessionId: string,
): ToolHostPort & { readonly checkpoints: CheckpointPort; close(): Promise<void> };
/** A host opened for no session (the harness's own files): it keeps no checkpoints. */
export function lazyToolHost(open: () => Promise<OpenedHost | OpenedPort>): ToolHostPort & { close(): Promise<void> };
export function lazyToolHost(
  open: () => Promise<OpenedHost | OpenedPort>,
  sessionId?: string,
): ToolHostPort & { readonly checkpoints?: CheckpointPort; close(): Promise<void> } {
  let opened: Promise<{ readonly port: ToolHostPort; dispose(): Promise<void> }> | null = null;
  let mode: Parameters<ToolHostPort['setMode']>[0] | null = null;
  let ask: Parameters<ToolHostPort['onPermissionRequest']>[0] | null = null;
  const get = () =>
    (opened ??= open().then(async (handle) => {
      // A3.14: a host whose commands receive the project's secrets hands no result over unscrubbed of them.
      const inner = 'port' in handle ? handle.port : inProcessToolHost(handle.host);
      const port = handle.secrets === undefined ? inner : redactingToolHost(inner, handle.secrets);
      if (mode !== null) await port.setMode(mode);
      if (ask !== null) port.onPermissionRequest(ask);
      return { port, dispose: () => handle.dispose() };
    }));
  const port: ToolHostPort = {
    hello: async () => (await get()).port.hello(),
    call: async (call, options) => (await get()).port.call(call, options),
    async setMode(next) {
      mode = next;
      if (opened !== null) await (await opened).port.setMode(next);
    },
    onPermissionRequest(handler) {
      ask = handler;
      let uninstall: (() => void) | null = null;
      if (opened !== null) void opened.then(({ port: inner }) => (uninstall = inner.onPermissionRequest(handler)));
      return () => {
        ask = null;
        uninstall?.();
      };
    },
  };
  return {
    ...port,
    // The one checkpoint store (A2.20): the session's own hidden refs, through the git feature's port.
    ...(sessionId === undefined ? {} : { checkpoints: checkpointPort(port, sessionId) }),
    async close() {
      if (opened !== null) await (await opened).dispose();
      opened = null;
    },
  };
}

/**
 * `auto`'s reviewer for a session's person: the fixed rules and screens, plus the person's own rules (Settings ›
 * Personalization, `reviewerRules`) after them when the settings module runs, and the session around each action
 * (`context`: ./review-context.ts › reviewContextFor — its goal, recent actions, the person's machines). A project has no reviewer rules of its
 * own yet; one would be a second guidance source here.
 */
export const reviewerFor = (
  model: ModelPort,
  guidance?: NonNullable<Parameters<typeof modelReviewer>[0]['guidance']>,
  decisionFor?: NonNullable<Parameters<typeof modelReviewer>[0]['decisionFor']>,
  context?: NonNullable<Parameters<typeof modelReviewer>[0]['context']>,
): ReviewerPort =>
  spendSkippedReviewer(
    modelReviewer({
      model,
      ...(guidance === undefined ? {} : { guidance }),
      ...(decisionFor === undefined ? {} : { decisionFor }),
      ...(context === undefined ? {} : { context }),
    }),
  );

/**
 * The reviewer under a spend limit that downgrades (server/features/spend-limits): a reached limit on the auto
 * reviewer sends nothing and answers "skipped: limit reached", so the action goes to the person, never allowed
 * unreviewed (the gate escalates an `escalate`; ../../../packages/agent-runtime/src/gate.ts).
 */
export function spendSkippedReviewer(inner: ReviewerPort, deadlineMs = REVIEW_DEADLINE_MS): ReviewerPort {
  return {
    async review(request, signal) {
      // A review never hangs a reply (2026-11-26: one waited for good on a context read): past the deadline its
      // work is stopped and the action goes to the person as a card, never allowed unreviewed.
      const stop = new AbortController();
      const onAbort = () => {
        stop.abort(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<{ readonly verdict: 'escalate'; readonly reason: string }>((resolve) => {
        timer = setTimeout(() => {
          stop.abort(new Error('the reviewer took too long'));
          resolve({
            verdict: 'escalate',
            reason: `the reviewer did not answer within ${String(Math.round(deadlineMs / 1000))} s: this one is yours`,
          });
        }, deadlineMs);
      });
      try {
        return await Promise.race([inner.review(request, stop.signal), late]);
      } catch (error) {
        if (error instanceof SpendLimitDowngradeError) return { verdict: 'escalate', reason: error.message };
        throw error;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    },
  };
}

/** The longest a review may take before the action goes to the person: the runtime's one limit (agent-runtime's gate.ts). */
export const REVIEW_DEADLINE_MS = REVIEWER_TIMEOUT_MS;

/** The person's own reviewer rules as the reviewer reads them (none without the settings module). */
export function personReviewerGuidance(
  services: AppServices,
  principal: Principal,
): NonNullable<Parameters<typeof modelReviewer>[0]['guidance']> | undefined {
  if (!moduleRuns(services, 'settings')) return undefined;
  return () => reviewerGuidanceFor(services.db, principal.userId);
}
