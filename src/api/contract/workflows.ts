/**
 * Workflows (A4g.1–A4g.3, A4g.6; docs/design/DESIGN.md § Loops, custom harnesses and agent-designed workflows): a
 * small orchestration script an agent or a person writes (`agent()`, `parallel()`, `pipeline()`, the four loops,
 * `verify()`, `askHuman()`), saved per project and VERSIONED (every save of a changed script is a new version),
 * PROMOTED to the organisation's or the server's library, and RUN by the server pass by pass in the project's
 * sandbox, never in the server's own process. Completed steps are cached, so an edited workflow re-runs only the
 * steps whose inputs changed. Each agent step names a tier or a difficulty; Frontier inside a loop needs a reason.
 *
 * A script, a step's prompt and an agent's answer are data the person reads, never instructions to the page.
 *
 * The library (A4g.11): every version says HOW IT WORKS (checked against its script; what does not match is flagged)
 * and, in plain words, what changed and why (a version without a note is refused); a workflow forked from another
 * shows its parent and the difference. Chains (A4g.12): a version declares the workflows it calls, the outputs it
 * publishes and the other workflows' outputs it waits on (a publish starts the waiting workflow: nothing polls), and
 * names the PLACEMENT POLICY that decides which machine runs each job. Harnesses (A4g.4) and checking kits (A4g.5).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type CodeWorkflowTier = 'fast' | 'standard' | 'strong' | 'frontier';
export type CodeWorkflowLibraryScope = 'org' | 'hub';
export type CodeWorkflowRunStatus = 'done' | 'failed' | 'refused' | 'waiting';
export type CodeWorkflowStepKind = 'agent' | 'verify' | 'ask' | 'wait' | 'call' | 'output';
export type CodeWorkflowStepOutcome = 'cached' | 'ran' | 'waiting' | 'failed';
export type CodeWorkflowLoopKind = 'repeat-until' | 'for-each' | 'every' | 'converge';

/** How a version works, in its author's words (A4g.11). */
export interface CodeWorkflowHow {
  readonly summary: string;
  /** The steps and loops it names (their ids), each with what it does. */
  readonly steps: readonly { readonly id: string; readonly says: string }[];
  /** The for-each loops it fans out over. */
  readonly fansOut: readonly string[];
  /** Its own questions or every-loops it waits on (their ids), or another workflow's output (`name:output`). */
  readonly waitsOn: readonly string[];
  readonly changes: string;
  readonly machines: string;
}

export type CodeWorkflowFlagCode =
  'no-description' | 'unknown-step' | 'not-a-fan-out' | 'unknown-wait' | 'undescribed-step' | 'dynamic-steps';

/** Something in the description that does not match the script (or a run). */
export interface CodeWorkflowFlag {
  readonly code: CodeWorkflowFlagCode;
  readonly id: string | null;
  readonly detail: string;
}

/** What a version declares about other workflows (A4g.12). */
export interface CodeWorkflowChain {
  /** Workflows of the project it may `call()`. */
  readonly calls: readonly string[];
  /** Outputs it may publish with `output()`. */
  readonly outputs: readonly string[];
  /** Other workflows' outputs it starts on (each publish of one starts a run of this workflow). */
  readonly waitsOn: readonly { readonly workflow: string; readonly output: string }[];
}

export interface CodeWorkflowVersion {
  readonly version: number;
  /** SHA-256 of the script, hex. */
  readonly sha: string;
  readonly bytes: number;
  /** What changed and why, in plain words (required for every new version). */
  readonly note: string;
  readonly createdBy: string | null;
  readonly createdAt: IsoTimestamp;
  readonly how?: CodeWorkflowHow | undefined;
  /** The description checked against the script when the version was saved. */
  readonly flags?: readonly CodeWorkflowFlag[] | undefined;
  readonly chain?: CodeWorkflowChain | undefined;
  /** The placement policy it refers to (by name); null: the project's own sandbox machine. */
  readonly placement?: string | null | undefined;
}

/** Where a forked workflow came from (A4g.11). */
export interface CodeWorkflowParent {
  readonly kind: 'library' | 'workflow';
  readonly name: string;
  readonly version: number;
  readonly sha: string;
  readonly libraryEntryId: Id | null;
  readonly projectId: Id | null;
  readonly workflowId: Id | null;
}

/** A workflow's checking kit (A4g.5), as kept with it. */
export interface CodeWorkflowKitView {
  readonly version: number;
  readonly sha: string;
  readonly status: 'proven' | 'refused';
  /** Why it was refused; null when proven. */
  readonly reason: string | null;
  readonly files: readonly string[];
  readonly subject: string;
  readonly check: string;
  readonly planted: number;
  readonly caught: number;
  /** The mutants that survived (their ids). */
  readonly surviving: readonly string[];
  readonly note: string;
  readonly createdAt: IsoTimestamp;
}

export interface CodeWorkflowStep {
  /** The step's loop path and id (`fix#2/patch`). */
  readonly key: string;
  readonly kind: CodeWorkflowStepKind;
  readonly tier: CodeWorkflowTier | null;
  readonly outcome: CodeWorkflowStepOutcome;
  readonly ms: number;
}

export interface CodeWorkflowLoop {
  readonly loop: CodeWorkflowLoopKind;
  readonly id: string;
  readonly rounds: number;
  readonly max: number;
  readonly stopped: 'condition' | 'max-rounds' | 'converged' | 'items-done';
  /** A converge loop that used every round without settling (the supervisor's "stuck"). */
  readonly stuck: boolean;
}

/** A question an `askHuman()` step is waiting on. */
export interface CodeWorkflowQuestion {
  readonly stepKey: string;
  readonly question: string;
  readonly choices: readonly string[];
}

export interface CodeWorkflowRun {
  readonly id: Id;
  readonly workflowId: Id;
  readonly version: number;
  readonly status: CodeWorkflowRunStatus;
  /** Why it was refused (a Frontier step in a loop without a reason, code outside a sandbox, …). */
  readonly refusal: { readonly code: string; readonly stepKey: string | null; readonly detail: string } | null;
  readonly error: string | null;
  readonly steps: readonly CodeWorkflowStep[];
  readonly loops: readonly CodeWorkflowLoop[];
  readonly questions: readonly CodeWorkflowQuestion[];
  /** The script's return value, as JSON text (at most 64 KiB). */
  readonly result: string | null;
  readonly startedAt: IsoTimestamp;
  readonly finishedAt: IsoTimestamp;
  /** Which machine ran each job (each pass and each check), by the placement policy (A4g.12). */
  readonly placements?: readonly CodeWorkflowPlacement[] | undefined;
  /** Steps the run took that the version's description does not mention (A4g.11). */
  readonly descriptionFlags?: readonly CodeWorkflowFlag[] | undefined;
  /** The workflows this run's outputs started (A4g.12). */
  readonly started?: readonly CodeWorkflowStarted[] | undefined;
  /** The output that started this run, when another workflow's publish did. */
  readonly trigger?: CodeWorkflowTrigger | null | undefined;
  /** The kit the run checked against, and whether it was proven before this run (reused). */
  readonly kit?: { readonly version: number; readonly sha: string; readonly reused: boolean } | null | undefined;
  /** The harness the run ran under (A4g.4). */
  readonly harness?: { readonly name: string; readonly version: number } | null | undefined;
  /** The supervisor flagged the run (a loop that did not converge): the inbox item it filed (A4g.7). */
  readonly supervisor?: { readonly signal: string; readonly attentionId: Id | null } | null | undefined;
}

export interface CodeWorkflowPlacement {
  /** The step's key for a check; `pass:<n>` for a pass. */
  readonly key: string;
  readonly kind: 'pass' | 'verify';
  readonly machine: string;
}

export interface CodeWorkflowStarted {
  readonly workflowId: Id;
  readonly workflowName: string;
  readonly runId: Id;
  readonly output: string;
}

export interface CodeWorkflowTrigger {
  readonly workflowId: Id;
  readonly workflowName: string;
  readonly output: string;
  readonly outputId: Id;
}

export interface CodeWorkflow {
  readonly id: Id;
  readonly projectId: Id;
  readonly name: string;
  readonly description: string;
  readonly latestVersion: number;
  /** Newest first. */
  readonly versions: readonly CodeWorkflowVersion[];
  /** Where it was promoted, and which version. */
  readonly promotions: readonly { readonly scope: CodeWorkflowLibraryScope; readonly version: number }[];
  readonly lastRun: CodeWorkflowRun | null;
  readonly updatedAt: IsoTimestamp;
  /** Where it was forked from; null when it was written here. */
  readonly forkedFrom?: CodeWorkflowParent | null | undefined;
  /** Its newest checking kit (A4g.5). */
  readonly kit?: CodeWorkflowKitView | null | undefined;
}

export interface CodeWorkflowList {
  readonly workflows: readonly CodeWorkflow[];
  /** Whether the person may save and run here (else they read only). */
  readonly canWork: boolean;
}

export interface SaveCodeWorkflowRequest {
  readonly name: string;
  readonly description: string;
  readonly source: string;
  /** What changed and why, in plain words: a new version without one is refused. */
  readonly note: string;
  readonly how?: CodeWorkflowHow | undefined;
  readonly chain?: CodeWorkflowChain | undefined;
  readonly placement?: string | null | undefined;
}

export interface CodeWorkflowSource {
  readonly workflowId: Id;
  readonly version: number;
  readonly source: string;
}

export interface PromoteCodeWorkflowRequest {
  readonly scope: CodeWorkflowLibraryScope;
  readonly version: number;
}

export interface CodeWorkflowLibraryEntry {
  readonly id: Id;
  readonly scope: CodeWorkflowLibraryScope;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly sha: string;
  readonly fromProjectId: Id | null;
  readonly promotedBy: string | null;
  readonly promotedAt: IsoTimestamp;
  readonly how?: CodeWorkflowHow | undefined;
}

export interface CodeWorkflowLibrary {
  readonly entries: readonly CodeWorkflowLibraryEntry[];
}

export interface CodeWorkflowLibraryQuery {
  /** Words to find in a name, a description or how it works; absent: everything. */
  readonly q?: string | undefined;
  /** Also search this project's own workflows. */
  readonly projectId?: string | undefined;
}

/** What a search of the library found: library entries, and the given project's workflows. */
export interface CodeWorkflowLibrarySearch {
  readonly entries: readonly CodeWorkflowLibraryEntry[];
  readonly workflows: readonly {
    readonly projectId: Id;
    readonly workflowId: Id;
    readonly name: string;
    readonly description: string;
    readonly latestVersion: number;
    readonly forkedFrom: CodeWorkflowParent | null;
  }[];
}

export interface ForkCodeWorkflowRequest {
  readonly from:
    | { readonly kind: 'library'; readonly entryId: Id }
    | { readonly kind: 'workflow'; readonly projectId: Id; readonly workflowId: Id; readonly version: number };
  /** The fork's name in this project. */
  readonly name: string;
  readonly note: string;
}

/** The `against` of getCodeWorkflowDiff that names the version's parent (any other value is a version number). */
export const DIFF_AGAINST_PARENT = 'parent';

/** A version against its parent or another version, line by line. */
export interface CodeWorkflowDiff {
  readonly workflowId: Id;
  readonly from: {
    readonly label: 'parent' | 'version';
    readonly name: string;
    readonly version: number;
    readonly sha: string;
  };
  readonly to: { readonly version: number; readonly sha: string };
  readonly lines: readonly { readonly op: 'same' | 'add' | 'del'; readonly text: string }[];
  readonly added: number;
  readonly removed: number;
}

export type CodePlacementJobKind = 'pass' | 'verify' | 'any';

/** A placement policy (A4g.12): which machine runs what; flows refer to it by name. */
export interface CodePlacementPolicy {
  readonly name: string;
  readonly version: number;
  readonly rules: readonly {
    readonly kind: CodePlacementJobKind;
    readonly steps: readonly string[];
    readonly machine: string;
  }[];
  readonly fallback: string | null;
  readonly note: string;
  readonly createdBy: string | null;
  readonly createdAt: IsoTimestamp;
  /** The workflows whose latest version refers to it. */
  readonly usedBy: readonly string[];
}

export interface CodePlacementPolicyList {
  readonly policies: readonly CodePlacementPolicy[];
}

export interface SaveCodePlacementPolicyRequest {
  readonly name: string;
  readonly rules: CodePlacementPolicy['rules'];
  readonly fallback: string | null;
  readonly note: string;
}

export interface SaveCodeWorkflowKitRequest {
  readonly files: readonly { readonly path: string; readonly content: string }[];
  readonly subject: string;
  readonly check: string;
  readonly planted: readonly { readonly id: string; readonly find: string; readonly replace: string }[];
  readonly note: string;
}

export type CodeHarnessTier = CodeWorkflowTier;
export type CodeHarnessMode = 'plan' | 'ask' | 'acceptEdits' | 'auto' | 'bypass';
export type CodeHarnessStatus = 'active' | 'proposed' | 'rejected' | 'superseded';

/** A harness (A4g.4): the agent's operating setup for one kind of work. */
export interface CodeHarnessSpec {
  readonly instructions: string;
  readonly roles: readonly { readonly name: string; readonly instructions: string }[];
  readonly tools: { readonly allow: readonly string[] | null; readonly deny: readonly string[] };
  readonly tiers: { readonly allowed: readonly CodeHarnessTier[]; readonly default: CodeHarnessTier };
  readonly mode: { readonly default: CodeHarnessMode; readonly max: CodeHarnessMode };
  readonly hooks: readonly string[];
  readonly verifier: readonly { readonly id: string; readonly command: string }[];
  readonly loop: { readonly maxRounds: number; readonly convergence: 'two-quiet' | 'score' };
  readonly budget: {
    readonly maxCostUsd: number | null;
    readonly maxWallMinutes: number | null;
    readonly maxAgentSteps: number | null;
    readonly maxFrontierSteps: number;
  };
  readonly done: { readonly definitionVersion: number | null; readonly criteria: readonly string[] };
}

export interface CodeHarness {
  readonly id: Id;
  readonly name: string;
  readonly version: number;
  readonly status: CodeHarnessStatus;
  readonly spec: CodeHarnessSpec;
  readonly note: string;
  readonly proposedByAgent: boolean;
  readonly proposedSessionId: string | null;
  readonly createdBy: string | null;
  readonly createdAt: IsoTimestamp;
  readonly decidedBy: string | null;
  readonly decidedAt: IsoTimestamp | null;
  readonly decisionNote: string | null;
}

export interface CodeHarnessList {
  /** Every version, newest first per name. */
  readonly harnesses: readonly CodeHarness[];
  readonly canWork: boolean;
}

export interface SaveCodeHarnessRequest {
  readonly name: string;
  readonly spec: CodeHarnessSpec;
  readonly note: string;
}

export interface ProposeCodeHarnessRequest extends SaveCodeHarnessRequest {
  /** The agent session that proposes it. */
  readonly sessionId: string | null;
}

export interface DecideCodeHarnessRequest {
  readonly accept: boolean;
  readonly note: string;
}

/** What a task asks for before its harness applies. */
export interface CodeHarnessTaskRequest {
  readonly tools: readonly string[];
  readonly mode: CodeHarnessMode | null;
  readonly tier: CodeHarnessTier | null;
  readonly maxCostUsd: number | null;
  readonly maxWallMinutes: number | null;
}

/** The task's setup under the harness it picked. */
export interface CodeHarnessTaskSetup {
  readonly harness: { readonly name: string; readonly version: number };
  readonly instructions: string;
  readonly tools: readonly string[];
  readonly withheld: readonly string[];
  readonly mode: CodeHarnessMode;
  readonly modeLowered: boolean;
  readonly tier: CodeHarnessTier;
  readonly allowedTiers: readonly CodeHarnessTier[];
  readonly budget: CodeHarnessSpec['budget'];
  readonly hooks: readonly string[];
  readonly verifier: CodeHarnessSpec['verifier'];
  readonly loop: CodeHarnessSpec['loop'];
  readonly done: CodeHarnessSpec['done'];
}

export interface RunCodeWorkflowRequest {
  /** Absent: the latest version. */
  readonly version?: number | undefined;
  /** JSON text handed to the script as its `args`. */
  readonly args?: string | undefined;
  /** The project's harness the run runs under (A4g.4): its tiers, loop policy and budget limit the run. */
  readonly harness?: string | undefined;
}

export interface AnswerCodeWorkflowRequest {
  readonly stepKey: string;
  readonly answer: string;
}

// @gen:types

export const workflowsApi = defineApi({
  endpoints: {
    listCodeWorkflows: endpoint.get('/v1/code/projects/:projectId/workflows').returns<CodeWorkflowList>(),
    saveCodeWorkflow: endpoint
      .post('/v1/code/projects/:projectId/workflows')
      .body<SaveCodeWorkflowRequest>()
      .returns<CodeWorkflow>(),
    getCodeWorkflowSource: endpoint
      .get('/v1/code/projects/:projectId/workflows/:workflowId/versions/:version')
      .returns<CodeWorkflowSource>(),
    promoteCodeWorkflow: endpoint
      .post('/v1/code/projects/:projectId/workflows/:workflowId/promote')
      .body<PromoteCodeWorkflowRequest>()
      .returns<CodeWorkflowLibraryEntry>(),
    runCodeWorkflow: endpoint
      .post('/v1/code/projects/:projectId/workflows/:workflowId/runs')
      .body<RunCodeWorkflowRequest>()
      .returns<CodeWorkflowRun>(),
    answerCodeWorkflow: endpoint
      .post('/v1/code/projects/:projectId/workflows/:workflowId/answers')
      .body<AnswerCodeWorkflowRequest>()
      .returns<CodeWorkflow>(),
    getCodeWorkflowLibrary: endpoint.get('/v1/code/workflow-library').returns<CodeWorkflowLibrary>(),
    searchCodeWorkflowLibrary: endpoint
      .get('/v1/code/workflow-library/search')
      .query<CodeWorkflowLibraryQuery>()
      .returns<CodeWorkflowLibrarySearch>(),
    forkCodeWorkflow: endpoint
      .post('/v1/code/projects/:projectId/workflow-forks')
      .body<ForkCodeWorkflowRequest>()
      .returns<CodeWorkflow>(),
    getCodeWorkflowDiff: endpoint
      .get('/v1/code/projects/:projectId/workflows/:workflowId/diff/:against')
      .returns<CodeWorkflowDiff>(),
    saveCodeWorkflowKit: endpoint
      .post('/v1/code/projects/:projectId/workflows/:workflowId/kit')
      .body<SaveCodeWorkflowKitRequest>()
      .returns<CodeWorkflowKitView>(),
    listCodePlacementPolicies: endpoint
      .get('/v1/code/projects/:projectId/placement-policies')
      .returns<CodePlacementPolicyList>(),
    saveCodePlacementPolicy: endpoint
      .post('/v1/code/projects/:projectId/placement-policies')
      .body<SaveCodePlacementPolicyRequest>()
      .returns<CodePlacementPolicy>(),
    listCodeHarnesses: endpoint.get('/v1/code/projects/:projectId/harnesses').returns<CodeHarnessList>(),
    saveCodeHarness: endpoint
      .post('/v1/code/projects/:projectId/harnesses')
      .body<SaveCodeHarnessRequest>()
      .returns<CodeHarness>(),
    proposeCodeHarness: endpoint
      .post('/v1/code/projects/:projectId/harness-proposals')
      .body<ProposeCodeHarnessRequest>()
      .returns<CodeHarness>(),
    decideCodeHarness: endpoint
      .post('/v1/code/projects/:projectId/harnesses/:harnessId/decision')
      .body<DecideCodeHarnessRequest>()
      .returns<CodeHarness>(),
    getCodeHarnessTaskSetup: endpoint
      .post('/v1/code/projects/:projectId/harnesses/by-name/:name/task-setup')
      .body<CodeHarnessTaskRequest>()
      .returns<CodeHarnessTaskSetup>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's workflows: their versions, promotions and last run. */
    listCodeWorkflows: (projectId: Id, options?: RequestOptions) =>
      request('listCodeWorkflows', { path: { projectId } }, options),
    /** Saves a workflow by name; a changed script becomes its next version, an unchanged one changes nothing. */
    saveCodeWorkflow: (projectId: Id, body: SaveCodeWorkflowRequest, options?: RequestOptions) =>
      request('saveCodeWorkflow', { path: { projectId }, body }, options),
    /** One version's script. */
    getCodeWorkflowSource: (projectId: Id, workflowId: Id, version: number, options?: RequestOptions) =>
      request('getCodeWorkflowSource', { path: { projectId, workflowId, version: String(version) } }, options),
    /** Copies a version into the organisation's library (its managers) or the server's (server admins). */
    promoteCodeWorkflow: (projectId: Id, workflowId: Id, body: PromoteCodeWorkflowRequest, options?: RequestOptions) =>
      request('promoteCodeWorkflow', { path: { projectId, workflowId }, body }, options),
    /** Runs a version in the project's sandbox; cached steps are not run again. */
    runCodeWorkflow: (projectId: Id, workflowId: Id, body: RunCodeWorkflowRequest, options?: RequestOptions) =>
      request('runCodeWorkflow', { path: { projectId, workflowId }, body }, options),
    /** Answers a question an `askHuman()` step is waiting on (run again to continue). */
    answerCodeWorkflow: (projectId: Id, workflowId: Id, body: AnswerCodeWorkflowRequest, options?: RequestOptions) =>
      request('answerCodeWorkflow', { path: { projectId, workflowId }, body }, options),
    /** The organisation's and the server's workflow libraries. */
    getCodeWorkflowLibrary: (options?: RequestOptions) => request('getCodeWorkflowLibrary', {}, options),
    /** Finds workflows in the libraries (and a project's own) by name, description or how they work. */
    searchCodeWorkflowLibrary: (query: CodeWorkflowLibraryQuery, options?: RequestOptions) =>
      request('searchCodeWorkflowLibrary', { query }, options),
    /** Forks a library entry or another project's version into this project; the fork records its parent. */
    forkCodeWorkflow: (projectId: Id, body: ForkCodeWorkflowRequest, options?: RequestOptions) =>
      request('forkCodeWorkflow', { path: { projectId }, body }, options),
    /** The latest version against its parent (`parent`) or an earlier version (its number), line by line. */
    getCodeWorkflowDiff: (projectId: Id, workflowId: Id, against: string, options?: RequestOptions) =>
      request('getCodeWorkflowDiff', { path: { projectId, workflowId, against } }, options),
    /** Proves a checking kit by mutation testing in the sandbox and keeps it with the workflow (refused or proven). */
    saveCodeWorkflowKit: (projectId: Id, workflowId: Id, body: SaveCodeWorkflowKitRequest, options?: RequestOptions) =>
      request('saveCodeWorkflowKit', { path: { projectId, workflowId }, body }, options),
    /** The project's placement policies (newest version of each). */
    listCodePlacementPolicies: (projectId: Id, options?: RequestOptions) =>
      request('listCodePlacementPolicies', { path: { projectId } }, options),
    /** Saves a placement policy; a changed one is its next version (with a note). */
    saveCodePlacementPolicy: (projectId: Id, body: SaveCodePlacementPolicyRequest, options?: RequestOptions) =>
      request('saveCodePlacementPolicy', { path: { projectId }, body }, options),
    /** The project's harnesses: every version, active, proposed, rejected or superseded. */
    listCodeHarnesses: (projectId: Id, options?: RequestOptions) =>
      request('listCodeHarnesses', { path: { projectId } }, options),
    /** A person saves a harness (active at once). */
    saveCodeHarness: (projectId: Id, body: SaveCodeHarnessRequest, options?: RequestOptions) =>
      request('saveCodeHarness', { path: { projectId }, body }, options),
    /** An agent proposes a harness or a change: it waits for a person to accept it. */
    proposeCodeHarness: (projectId: Id, body: ProposeCodeHarnessRequest, options?: RequestOptions) =>
      request('proposeCodeHarness', { path: { projectId }, body }, options),
    /** A person accepts or rejects a proposed harness. */
    decideCodeHarness: (projectId: Id, harnessId: Id, body: DecideCodeHarnessRequest, options?: RequestOptions) =>
      request('decideCodeHarness', { path: { projectId, harnessId }, body }, options),
    /** A task's setup under the harness it picks (its tools, mode, tier and budget limited by it). */
    getCodeHarnessTaskSetup: (projectId: Id, name: string, body: CodeHarnessTaskRequest, options?: RequestOptions) =>
      request('getCodeHarnessTaskSetup', { path: { projectId, name }, body }, options),
    // @gen:client
  }),
});
