/**
 * Planning mode's records (A2.24, § Planning mode, in depth): a plan is a structured document with steps that name
 * their files, what they reuse and how each is checked; it is critiqued against the code, approved by a person (whole
 * or step by step) and then runs live, with deviations written into it. Pure types; the runtime imports no contract
 * module (the boundary test), so the part shapes here are structural twins of `src/api/contract/agent-parts.ts`
 * (the unit suite holds them assignable).
 */

export interface PlanFile {
  /** Root-relative, forward slashes. */
  readonly path: string;
  /** True when the step creates it; false when it must already exist (the critic checks both). */
  readonly isNew: boolean;
}

export interface PlanEstimate {
  readonly minutes: number;
  readonly costUsd: number;
  /** Always `estimate`: a number from past work is never presented as a fact. */
  readonly label: 'estimate';
}

export interface PlanStep {
  readonly id: string;
  readonly title: string;
  readonly files: readonly PlanFile[];
  /** Existing code the step reuses (a symbol or a path), so nothing is written twice. */
  readonly reuses: readonly string[];
  /** How the step will be checked (a test, a command, a rule). Required: a step with none is refused. */
  readonly check: string;
  readonly laneId: string | null;
  readonly estimate: PlanEstimate | null;
}

export interface PlanDecision {
  readonly text: string;
  readonly reason: string;
}

export interface PlanLane {
  readonly id: string;
  readonly stepIds: readonly string[];
  /** The kind of machine (`linux`, `windows`, `gpu`) or null for any. */
  readonly machine: string | null;
}

export interface PlanDocument {
  readonly title: string;
  readonly context: string;
  readonly decisions: readonly PlanDecision[];
  readonly steps: readonly PlanStep[];
  readonly lanes: readonly PlanLane[];
  readonly risks: readonly string[];
  readonly assumptions: readonly string[];
  readonly knownUnknowns: readonly string[];
}

/**
 * `done`: every step finished (or the person closed it with none left open); `closed`: the person set it aside with
 * steps still open (they stay on the record as left open). Neither holds the session's work any more.
 */
export type PlanStatus = 'draft' | 'critiqued' | 'approved' | 'needs_reapproval' | 'done' | 'closed';

export type PlanStepProgress = 'pending' | 'in_progress' | 'done' | 'skipped' | 'blocked';

export interface PlanProblem {
  readonly kind:
    | 'missing_file'
    | 'file_exists'
    | 'no_check'
    | 'no_steps'
    | 'duplicate_step'
    | 'unknown_lane_step'
    | 'invariant'
    | 'instruction'
    | 'path'
    /** A5.68: a plan of some size with no check that runs the result as a whole. */
    | 'no_whole_check';
  readonly stepId: string | null;
  readonly message: string;
}

export interface PlanDeviation {
  readonly at: number;
  readonly stepId: string | null;
  readonly reason: string;
  /** Inside the approved scope (recorded) or beyond it (stopped for re-approval). */
  readonly beyondScope: boolean;
  /**
   * A change the approved plan REFUSED (an edit of a step the person has not approved, a path outside the project):
   * recorded so the person sees what stopped the agent and can set the plan aside. Absent on every other entry.
   */
  readonly refused?: boolean;
}

/** The person closed the plan (`closed`, or `done` with nothing left open): when, who, and the steps left open. */
export interface PlanClosure {
  readonly at: number;
  /** The host's id for the person, or null when not known. */
  readonly by: string | null;
  /** The steps not done or skipped when it was closed, in plan order: kept on the record, never deleted. */
  readonly leftOpen: readonly string[];
}

/** A plan as stored: versioned, with its critique, what was approved and every deviation. */
export interface PlanRecord {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  /** Every new idea folded in makes a new version. */
  readonly version: number;
  readonly document: PlanDocument;
  readonly status: PlanStatus;
  /** The critic's last verdict (null before the first). `ok` with no problems is what `critiqued` needs. */
  readonly critique: {
    readonly ok: boolean;
    readonly problems: readonly PlanProblem[];
    /** Non-blocking: a behaviour step whose check tests parts only (A5.68). */
    readonly advice?: readonly string[];
  } | null;
  /** Steps the person approved (all of them, or some). Empty unless `status` is `approved`. */
  readonly approvedStepIds: readonly string[];
  readonly progress: Readonly<Record<string, PlanStepProgress>>;
  readonly deviations: readonly PlanDeviation[];
  /** The person's comments, each on a section (`context`, `decisions`, `risks`, or a step id); the model reads them. */
  readonly comments?: readonly PlanComment[];
  /** Who approved the current version (the host's id for the person), or null / absent before approval. */
  readonly approvedBy?: string | null;
  /** Set when the person closed it (./record.ts › closePlan); absent on an open plan. */
  readonly closure?: PlanClosure | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface PlanComment {
  readonly id: string;
  /** `context`, `decisions`, `steps`, `risks`, or a step's id. */
  readonly section: string;
  readonly text: string;
  readonly by: string;
  readonly at: number;
}

/** A change a running plan is about to make, as the scope check sees it. */
export type PlanChange =
  | { readonly kind: 'touch'; readonly paths: readonly string[] }
  | { readonly kind: 'new_step'; readonly title: string }
  | { readonly kind: 'drop_check'; readonly stepId: string }
  | { readonly kind: 'new_approach'; readonly stepId: string; readonly summary: string };

export type ScopeVerdict = { readonly within: true } | { readonly within: false; readonly reasons: readonly string[] };

/** What the gate says about one action while a plan exists. */
export type ActionVerdict = { readonly allow: true } | { readonly allow: false; readonly reason: string };

/** `plan` part (the to-do list) and `plan_step`, structurally the contract's. */
export interface PlanTodoPart {
  readonly type: 'plan';
  readonly id: string;
  readonly todos: readonly {
    readonly id: string;
    readonly content: string;
    readonly status: 'pending' | 'in_progress' | 'completed';
  }[];
}

export interface PlanStepPartShape {
  readonly type: 'plan_step';
  readonly id: string;
  readonly planId: string;
  readonly stepId: string;
  readonly title: string;
  readonly status: PlanStepProgress;
  readonly files: readonly string[];
  readonly laneId: string | null;
}
