/**
 * Plans and the project's knowledge (docs/design/DESIGN.md § Planning mode, in depth; § Project initialization:
 * `/init`; § Harness ideas 1–2): a session's plan as the person reviews it (approve whole or by step, comment on a
 * section, edit inline), the project's invariants and tripwires (accept or reject), and `/init`'s proposal reviewed
 * item by item before anything is written.
 *
 * Plans live in the project as `<data folder>/plans/<id>.md`, the knowledge under `<data folder>/knowledge/`: these endpoints read and
 * change them for the person; the agent never approves its own plan. Text in a plan, an invariant or a tripwire is
 * data, shown to the person, never run as an instruction.
 */
import type { PermissionMode, PlanStepStatus } from './agent-parts.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** `done`: finished; `closed`: the person set it aside with steps left open. Neither holds the session's work. */
export type CodePlanStatus = 'draft' | 'critiqued' | 'approved' | 'needs_reapproval' | 'done' | 'closed';

export interface CodePlanFile {
  readonly path: string;
  readonly isNew: boolean;
}

export interface CodePlanDocumentStep {
  readonly id: string;
  readonly title: string;
  readonly files: readonly CodePlanFile[];
  readonly reuses: readonly string[];
  readonly check: string;
  readonly laneId: string | null;
}

export interface CodePlanDocument {
  readonly title: string;
  readonly context: string;
  readonly decisions: readonly { readonly text: string; readonly reason: string }[];
  readonly steps: readonly CodePlanDocumentStep[];
  readonly risks: readonly string[];
  readonly assumptions: readonly string[];
  readonly knownUnknowns: readonly string[];
}

export interface CodePlanComment {
  readonly id: string;
  /** `context`, `decisions`, `steps`, `risks`, or a step's id. */
  readonly section: string;
  readonly text: string;
  readonly by: string;
  readonly at: IsoTimestamp;
}

export interface CodePlanProblem {
  readonly kind: string;
  readonly stepId: string | null;
  readonly message: string;
}

export interface CodePlanDeviation {
  readonly at: IsoTimestamp;
  readonly stepId: string | null;
  readonly reason: string;
  /** Beyond the approved scope: the plan stopped for re-approval. */
  readonly beyondScope: boolean;
  /** A change the approved plan refused (an edit of a step not approved): what stopped the agent. */
  readonly refused?: boolean;
}

/** The person closed the plan: when, who, and the steps left open (kept on the plan, never deleted). */
export interface CodePlanClosure {
  readonly at: IsoTimestamp;
  readonly by: string | null;
  readonly leftOpen: readonly string[];
}

export interface CodePlan {
  readonly id: string;
  readonly sessionId: Id;
  readonly version: number;
  readonly status: CodePlanStatus;
  readonly document: CodePlanDocument;
  readonly progress: Readonly<Record<string, PlanStepStatus>>;
  /** The critic's problems with this version (empty when it found none, or has not run). */
  readonly problems: readonly CodePlanProblem[];
  readonly approvedStepIds: readonly string[];
  readonly approvedBy: string | null;
  readonly comments: readonly CodePlanComment[];
  readonly deviations: readonly CodePlanDeviation[];
  /** Set once the person closed it; absent on an open plan. */
  readonly closure?: CodePlanClosure;
  /** The document as the project keeps it. */
  readonly path: string;
  readonly markdown: string;
  readonly updatedAt: IsoTimestamp;
}

export interface CodeSessionPlan {
  /** The session's open plan (else its newest), or null when it has none. */
  readonly plan: CodePlan | null;
  /**
   * The session's mode when this action changed it: approving a plan while the session is in Plan mode moves it to
   * Ask (Plan mode writes nothing but the plan), so the mode picker can follow.
   */
  readonly permissionMode?: PermissionMode;
  /** Closing marked the project's plan document closed too (its status line), so nothing asks for its progress. */
  readonly planDocumentClosed?: boolean;
}

export type CodePlanAction =
  | { readonly action: 'approve'; readonly steps: 'all' | readonly string[] }
  | { readonly action: 'comment'; readonly section: string; readonly text: string }
  | { readonly action: 'edit'; readonly document: CodePlanDocument }
  /**
   * The person closes the plan (finished, or set aside to move on in the same chat): its open steps stay on it as
   * left open, it holds the work no more, and the project's open plan document is marked closed too.
   */
  | { readonly action: 'close' };

export type CodeInvariantRule =
  | { readonly kind: 'forbid_pattern'; readonly pathGlob: string; readonly pattern: string }
  | { readonly kind: 'require_pattern'; readonly pathGlob: string; readonly pattern: string }
  | { readonly kind: 'forbid_path'; readonly pathGlob: string };

export interface CodeInvariant {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  readonly rule: CodeInvariantRule;
  readonly severity: 'error' | 'warning';
  readonly origin: 'init' | 'incident' | 'manual';
  /** Only an accepted invariant is enforced. */
  readonly status: 'proposed' | 'accepted';
}

export interface CodeTripwireTrigger {
  readonly pathGlob: string | null;
  readonly pattern: string | null;
  readonly toolName: string | null;
}

export interface CodeTripwire {
  readonly id: string;
  readonly title: string;
  readonly trigger: CodeTripwireTrigger;
  readonly status: 'proposed' | 'accepted';
  /** What it puts in front of the agent when it fires (null when it names a shared memory instead). */
  readonly text: string | null;
}

export interface CodeStaleModule {
  readonly module: string;
  readonly changed: number;
  readonly total: number;
}

export interface CodeKnowledge {
  readonly invariants: readonly CodeInvariant[];
  readonly tripwires: readonly CodeTripwire[];
  /** Modules that changed a lot since `/init` ran: their brief is stale (`/init --refresh`). */
  readonly staleModules: readonly CodeStaleModule[];
  readonly appliedAt: IsoTimestamp | null;
}

export interface DecideCodeKnowledgeRequest {
  readonly kind: 'invariant' | 'tripwire';
  readonly id: string;
  readonly decision: 'accept' | 'reject';
}

export type CodeInitDepth = 'quick' | 'standard' | 'deep';

export interface ProposeCodeInitRequest {
  readonly depth: CodeInitDepth;
  /** Propose only what changed since `/init` last ran. */
  readonly refresh?: boolean;
}

export type CodeInitItemKind =
  | 'instructions'
  | 'brief'
  | 'module_map'
  | 'glossary'
  | 'commands'
  | 'onboarding'
  | 'module_instructions'
  | 'invariant'
  | 'tripwire';

export interface CodeInitItem {
  readonly id: string;
  readonly kind: CodeInitItemKind;
  readonly title: string;
  /** The file it writes, or null for an invariant or a tripwire. */
  readonly path: string | null;
  readonly content: string | null;
  /** `conflict`: you edited the file since `/init` wrote it; it applies only as your edit. */
  readonly action: 'create' | 'update' | 'conflict';
  readonly invariant: Omit<CodeInvariant, 'id' | 'status'> | null;
  readonly tripwire: { readonly trigger: CodeTripwireTrigger; readonly text: string } | null;
}

export interface CodeInitCommand {
  readonly purpose: 'build' | 'test' | 'lint' | 'typecheck' | 'dev';
  readonly command: string;
  readonly proven: boolean;
  readonly note: string | null;
}

export interface CodeInitProposal {
  /** Names this proposal for `applyCodeInit` (kept by the server for a while). */
  readonly proposalId: string;
  readonly depth: CodeInitDepth;
  readonly items: readonly CodeInitItem[];
  /** Instruction files found and kept byte-identical. */
  readonly keptFiles: readonly string[];
  /** Targets that exist and were not written by `/init`: left alone. */
  readonly keptTargets: readonly string[];
  readonly commands: readonly CodeInitCommand[];
  readonly explorers: readonly { readonly module: string; readonly task: string }[];
}

export type CodeInitDecision =
  | { readonly itemId: string; readonly decision: 'accept' | 'drop' }
  | { readonly itemId: string; readonly decision: 'edit'; readonly content: string };

export interface ApplyCodeInitRequest {
  readonly proposalId: string;
  readonly decisions: readonly CodeInitDecision[];
}

export interface CodeInitResult {
  readonly written: readonly string[];
  readonly invariants: readonly string[];
  readonly tripwires: readonly string[];
  readonly skipped: readonly { readonly itemId: string; readonly reason: string }[];
}

// @gen:types

export const knowledgeApi = defineApi({
  endpoints: {
    getCodeSessionPlan: endpoint.get('/v1/code/sessions/:sessionId/plan').returns<CodeSessionPlan>(),
    actOnCodeSessionPlan: endpoint
      .post('/v1/code/sessions/:sessionId/plan/actions')
      .body<CodePlanAction>()
      .returns<CodeSessionPlan>(),
    getCodeKnowledge: endpoint.get('/v1/code/projects/:projectId/knowledge').returns<CodeKnowledge>(),
    decideCodeKnowledge: endpoint
      .post('/v1/code/projects/:projectId/knowledge/decision')
      .body<DecideCodeKnowledgeRequest>()
      .returns<CodeKnowledge>(),
    proposeCodeInit: endpoint
      .post('/v1/code/projects/:projectId/init')
      .body<ProposeCodeInitRequest>()
      .returns<CodeInitProposal>(),
    applyCodeInit: endpoint
      .post('/v1/code/projects/:projectId/init/apply')
      .body<ApplyCodeInitRequest>()
      .returns<CodeInitResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The session's plan: steps, status, problems, comments, deviations and its document. */
    getCodeSessionPlan: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionPlan', { path: { sessionId } }, options),
    /**
     * The person approves the plan (whole or by step), comments on a section, edits it into a new version, or closes it
     * (it then holds the work no more).
     */
    actOnCodeSessionPlan: (sessionId: Id, body: CodePlanAction, options?: RequestOptions) =>
      request('actOnCodeSessionPlan', { path: { sessionId }, body }, options),
    /** The project's invariants and tripwires, and the modules whose brief is stale. */
    getCodeKnowledge: (projectId: Id, options?: RequestOptions) =>
      request('getCodeKnowledge', { path: { projectId } }, options),
    /** Accepts or rejects (removes) an invariant or a tripwire. */
    decideCodeKnowledge: (projectId: Id, body: DecideCodeKnowledgeRequest, options?: RequestOptions) =>
      request('decideCodeKnowledge', { path: { projectId }, body }, options),
    /** Runs `/init` (or `--refresh`) in the project's sandbox and returns what it proposes; nothing is written. */
    proposeCodeInit: (projectId: Id, body: ProposeCodeInitRequest, options?: RequestOptions) =>
      request('proposeCodeInit', { path: { projectId }, body }, options),
    /** Writes the items the person accepted or edited; dropped ones are not written. */
    applyCodeInit: (projectId: Id, body: ApplyCodeInitRequest, options?: RequestOptions) =>
      request('applyCodeInit', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
