/**
 * The round-two seams (docs/architecture/quality-program.md; A5.42): the ports each quality lane implements, and the
 * bundle the turn loop is given. The loop (../loop.ts) and the server (server/features/quality/wiring.ts) call ONLY
 * these; each lane replaces the body of its own stub (./stubs/*.ts) and touches nothing shared.
 *
 *  - `SyntaxGatePort`    GATE: an edit whose RESULT does not parse is refused before it runs.
 *  - `TestProtectPort`   TESTS: an edit to an existing test, acceptance or spec file is refused while implementing;
 *                        a diff that weakens an assertion is flagged.
 *  - `StopGatePort`      GATE (the definition of done), REVIEW (through `reviewStopGate`), HORIZON (the session's
 *                        end): asked when the model ends its turn; `return` sends it back to work, bounded.
 *  - `ReviewPort`        REVIEW: findings on the DIFF (its input has no transcript, by type).
 *  - `FileStatePort`     HORIZON: the file-state ledger, fed from every tool step.
 *  - `StartContextSlot`  HORIZON, K3 (the server's composer, server/features/sessions/start-context.ts): one ordered
 *                        part of a session's starting context.
 *  - `ContextShapePort`  CONTEXT: masks old tool results in what one model call is sent, and adds the recitation
 *                        trailer (neither is saved: the history stays as it happened).
 *
 * Each seam runs only while its switch is on (./switches.ts); with every switch off the loop calls none of them.
 */
import type { Refusal } from '../gate.ts';
import type { VerifierReport } from '../done/index.ts';
import type { Harness, PlanState } from '../planning/harness.ts';
import type { ModelMessage, RuntimePorts } from '../ports.ts';
import type { AnyAgentTool } from '../tools/types.ts';
import type { AgentSession, Step, StepToolCall } from '../types.ts';
import type { QualitySwitchKey, QualitySwitches } from './switches.ts';

// ── refusals ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The rule ids a quality seam refuses under (../gate.ts › Refusal; the step's card shows the rule). */
export type QualityRuleId = 'quality.syntax' | 'quality.tests' | 'quality.scope';

/**
 * A quality refusal: `quality.syntax` needs nothing but a corrected edit; `quality.tests` needs the person's approval
 * of a `propose_test_change` card; `quality.scope` (an approved plan's scope on a Claude Code run) needs a re-approval.
 */
export const qualityRefusal = (ruleId: QualityRuleId, reason: string): Refusal => ({
  ruleId,
  rule: reason,
  needs: ruleId === 'quality.syntax' ? 'none' : 'approval',
});

// ── before a tool runs ────────────────────────────────────────────────────────────────────────────────────────

/** One tool call as a pre-tool seam sees it: before validation's value, with the tool that would run it. */
export interface PreToolCall {
  readonly ports: RuntimePorts;
  readonly session: AgentSession;
  readonly call: StepToolCall;
  /** The offered tool of that name, or null (an unknown tool: the loop refuses it on its own). */
  readonly tool: AnyAgentTool | null;
  /** The turn's input (the task), for a seam that reads its kind (a test task may edit tests). */
  readonly task: string;
  /**
   * The turn's switches, as the loop read them (./loop-seams.ts › holdBeforeTool sets them): a seam asked for more than
   * one switch's sake (test protection carries reproduction-first's edit hold) reads which are on. Absent: a caller
   * that does not know them; the seam then acts as if its own switch were on.
   */
  readonly switches?: QualitySwitches;
  readonly signal: AbortSignal;
}

export type PreToolVerdict =
  | { readonly allow: true }
  | {
      readonly allow: false;
      readonly ruleId: QualityRuleId;
      /** Said to the model as the tool's result: what was wrong and what to do (the error, ±5 lines). */
      readonly message: string;
    };

export const ALLOW: PreToolVerdict = { allow: true };

export interface SyntaxGatePort {
  check(call: PreToolCall): Promise<PreToolVerdict>;
}

/** A removed or weakened assertion in a diff (`expect(x).toEqual(y)` → `toBeDefined()`, a `.skip`, a lower bound). */
export interface AssertionFlag {
  readonly path: string;
  readonly line: number | null;
  readonly kind: 'removed' | 'skipped' | 'only' | 'xfail' | 'loosened' | 'threshold';
  readonly before: string;
  readonly after: string | null;
}

export interface TestProtectPort {
  check(call: PreToolCall): Promise<PreToolVerdict>;
  /** The assertion flags of one file's change (`before` null: a new file, which is never flagged). */
  assertionFlags(change: {
    readonly path: string;
    readonly before: string | null;
    readonly after: string | null;
  }): readonly AssertionFlag[];
}

// ── when the model ends its turn ──────────────────────────────────────────────────────────────────────────────

/** At most this many times a turn do the stop gates send the model back (Claude Code's own Stop cap is 8). */
export const MAX_QUALITY_RETURNS = 3;

export interface StopGateInput {
  readonly ports: RuntimePorts;
  readonly harness: Harness | undefined;
  readonly session: AgentSession;
  /** The turn's input. */
  readonly task: string;
  readonly turnId: string;
  readonly steps: readonly Step[];
  /** Files the turn changed so far. */
  readonly changedPaths: readonly string[];
  /**
   * The checkpoint the turn started from (its rewind point, ../loop/checkpoint.ts), or null/absent when none was
   * taken. A gate that reads the turn's change diffs against it, so a commit made during the turn hides nothing.
   */
  readonly checkpointId?: string | null;
  /** The model's last words ("done", or why not). */
  readonly lastText: string;
  /** How many times the gates already sent this turn back. */
  readonly returns: number;
  readonly signal: AbortSignal;
}

export type StopVerdict =
  | { readonly verdict: 'pass' }
  /** End the turn now as not done (the model said why it cannot pass, or stopped to ask the person): no return. */
  | { readonly verdict: 'halt'; readonly check: string }
  | {
      readonly verdict: 'return';
      /** The check that is not met (`typecheck server`, `review: 2 findings`), for the "not done" status. */
      readonly check: string;
      /** Said to the model as the next message: what failed and what to do. */
      readonly message: string;
    };

export const PASS: StopVerdict = { verdict: 'pass' };

export interface StopGatePort {
  /** The gate's name (`done`, `review`, `session-end`): the order the loop asks them in is the bundle's. */
  readonly id: string;
  /** The switch that turns it on: off, the loop never asks it. */
  readonly switch: QualitySwitchKey;
  atStop(input: StopGateInput): Promise<StopVerdict>;
}

/** The "not done" a turn ends with when the gates still return at the cap: never reported as success. */
export const notDoneLine = (check: string): string => `not done: ${check}`;

// ── review ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the reviewer is given: the task, the change and its checks. NEVER the coder's transcript (no steps here). */
export interface ReviewInput {
  readonly ports: RuntimePorts;
  readonly session: AgentSession;
  readonly task: string;
  readonly changedPaths: readonly string[];
  /**
   * The commit-ish the turn started from (its checkpoint's ref), or null/absent: diff against HEAD. The change is the
   * working tree against it, so a commit the coder made before it stopped is still reviewed.
   */
  readonly baseRef?: string | null;
  /**
   * The coder's last words at this stop (why a finding is out of scope, say). For FILING only: a reviewer keeps them
   * beside the findings it files for the person and never puts them in a model's prompt.
   */
  readonly lastText?: string;
  /** The plan store, the invariants and the verifier (the reviewer may ask the verifier for the checks' results). */
  readonly harness: Harness | undefined;
  /** The verifier's report for the change when the caller already has one; null: ask `harness.verifier`. */
  readonly verifier: VerifierReport | null;
  /** The assertion flags of one file's change (TESTS' port): the reviewer reads them over the diff it builds. */
  readonly assertionFlagsOf: TestProtectPort['assertionFlags'];
  readonly signal: AbortSignal;
}

export interface ReviewFinding {
  readonly path: string;
  readonly line: number | null;
  readonly severity: 'high' | 'medium' | 'low';
  /** A concrete failure: inputs or state → the wrong result. */
  readonly failure: string;
}

export interface ReviewPort {
  /** Findings that survived the refute pass; empty when the change is clean (or nothing was reviewed). */
  review(input: ReviewInput): Promise<readonly ReviewFinding[]>;
}

// ── the file-state ledger ─────────────────────────────────────────────────────────────────────────────────────

export type FileStateOp = 'created' | 'modified' | 'examined' | 'deleted';

export interface FileStateEntry {
  readonly path: string;
  readonly op: FileStateOp;
  /** Why: the step's stated intent or plan step. */
  readonly why: string;
  readonly turnId: string;
}

/** One finished tool step, as the ledger is fed it. */
export interface FileStateEvent {
  readonly session: AgentSession;
  readonly turnId: string;
  readonly tool: string;
  readonly input: unknown;
  readonly ok: boolean;
  readonly readOnly: boolean;
  /** The paths the call named, and those it changed. */
  readonly paths: readonly string[];
  readonly changed: readonly string[];
  /** The model's words in the round the call was made in (the step's intent). */
  readonly intent: string;
}

export interface FileStatePort {
  record(event: FileStateEvent): Promise<void>;
  /** The session's ledger (oldest first): every handoff and compaction carries it. */
  snapshot(sessionId: string): Promise<readonly FileStateEntry[]>;
}

// ── the starting context ──────────────────────────────────────────────────────────────────────────────────────

/** The composer's slots, in the order they are shown (server/features/sessions/start-context.ts). */
export const START_CONTEXT_SLOTS = [
  'rules',
  'environment',
  'resources',
  'smoke',
  'plan',
  'acceptance',
  'handoff',
  'fileLedger',
  'map',
] as const;
export type StartContextSlotId = (typeof START_CONTEXT_SLOTS)[number];

export interface StartContextInput {
  readonly session: AgentSession;
  readonly switches: QualitySwitches;
  /** Why the context is built: a new session, a resumed one, or after a compaction (Claude Code's SessionStart). */
  readonly reason: 'startup' | 'resume' | 'compact';
  /**
   * Which engine runs the turns it starts: this app's loop (`hub`, the default) or Claude Code, whose own edits pass
   * none of this app's pre-tool seams (a slot that describes such a hold says nothing there).
   */
  readonly engine?: 'hub' | 'claude-code';
  readonly signal: AbortSignal;
}

export interface StartContextPart {
  /** The section's label in the visible starting context. */
  readonly label: string;
  readonly text: string;
}

export interface StartContextSlot {
  readonly id: StartContextSlotId;
  /** The switch that turns it on (the `rules` slot reads several and has none: it is on when any rule is). */
  readonly switch: QualitySwitchKey | null;
  /** The slot's part, or null when it has nothing to say (the composer leaves it out). */
  render(input: StartContextInput): Promise<StartContextPart | null>;
}

// ── what one model call is sent ───────────────────────────────────────────────────────────────────────────────

export interface ContextShapeInput {
  readonly session: AgentSession;
  readonly steps: readonly Step[];
  /** When the turn started (the trailer's elapsed time). */
  readonly startedAt: number;
  readonly now: number;
  readonly signal: AbortSignal;
  /**
   * Where the session's plans stand now (the loop's harness), asked only when the trailer would repeat a plan: a plan
   * the person closed or that finished is never recited. Absent: not known (a bare test, a host with no harness).
   */
  readonly planState?: () => Promise<PlanState>;
}

/** What the loop knows of one call when it masks (HW §4): its model and the size of its system prompt and tools. */
export interface MaskCall {
  /** The model the person picked, or null (the router's). */
  readonly modelId: string | null;
  /** The system prompt's and the tool list's characters. */
  readonly fixedChars: number;
}

export interface ContextShapePort {
  /**
   * The messages one model call is sent (`masking`): old tool results stubbed at fixed boundaries, errors never. The
   * saved history is never changed; the same input gives the same output (a cache-stable prefix).
   */
  mask(messages: readonly ModelMessage[], call?: MaskCall): readonly ModelMessage[];
  /** The recitation trailer added after the last message of one call (`recitation`), or null for none. */
  trailer(input: ContextShapeInput): Promise<string | null>;
  /** A call's model's context window in tokens, or null when not known (the in-turn compaction's measure). */
  windowOf?(modelId: string | null): number | null;
}

// ── the bundle the loop is given ──────────────────────────────────────────────────────────────────────────────

export interface QualityHooks {
  /** The session's switches, read once at the start of each turn. */
  switches(session: AgentSession, signal: AbortSignal): Promise<QualitySwitches>;
  readonly syntaxGate: SyntaxGatePort;
  readonly testProtect: TestProtectPort;
  /** In the order they are asked; the first `return` wins. */
  readonly stopGates: readonly StopGatePort[];
  readonly fileState: FileStatePort;
  readonly context: ContextShapePort;
}
