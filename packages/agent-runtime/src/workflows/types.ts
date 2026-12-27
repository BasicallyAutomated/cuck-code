/**
 * Workflows (A4g.1–A4g.3, A4g.6; DESIGN § Loops, custom harnesses and agent-designed workflows): a small orchestration
 * script an agent or a person writes, run by a deterministic runner. The script runs in a SANDBOX (./driver.ts is the
 * program that hosts it there); everything it asks for — an agent step, a check, a question, a wait — comes back to
 * the host as a NEED, which the host validates (./loops.ts, ./tiers.ts), runs through its ports, caches
 * (./cache.ts) and hands back on the next pass (./runner.ts). Pure types here; no I/O in this folder.
 */
import type { TaskDifficulty, Tier } from '@cuckcode/model-routing';

/** The four loop forms (A4g.1). */
export const LOOP_KINDS = ['repeat-until', 'for-each', 'every', 'converge'] as const;
export type LoopKind = (typeof LOOP_KINDS)[number];

/** One level of loop a step sits in: which loop, which round (from 0), and the loop's declared maximum. */
export interface LoopSegment {
  readonly loop: LoopKind;
  readonly id: string;
  readonly round: number;
  readonly max: number;
}

/** Where a step sits: the loops around it, outermost first (empty: not in a loop). */
export type StepPath = readonly LoopSegment[];

interface NeedBase {
  /** The step's own id, unique among its siblings (the script names it). */
  readonly id: string;
  readonly path: StepPath;
}

/** An `agent()` step: one model call at a named tier or difficulty (A4g.6). */
export interface AgentNeed extends NeedBase {
  readonly kind: 'agent';
  readonly prompt: string;
  readonly system: string | null;
  readonly tier: Tier | null;
  readonly difficulty: TaskDifficulty | null;
  /** Why this step needs its tier: required for Frontier inside a loop. */
  readonly reason: string | null;
}

/** A `verify()` step: a command run in the project's sandbox; it passes when it exits 0. Never cached. */
export interface VerifyNeed extends NeedBase {
  readonly kind: 'verify';
  readonly command: readonly string[];
  readonly cwd: string | null;
  readonly timeoutSeconds: number | null;
}

/** An `askHuman()` step: a question for a person; the run waits until it is answered. */
export interface AskNeed extends NeedBase {
  readonly kind: 'ask';
  readonly question: string;
  readonly choices: readonly string[];
}

/** An `every()` loop's pause before its next round (the runner's clock, never the sandbox's). */
export interface WaitNeed extends NeedBase {
  readonly kind: 'wait';
  readonly ms: number;
}

/**
 * A `call()` step (A4g.12): runs another workflow of the project, named in the version's declared chain, and answers
 * with how that run ended. Never cached: each call is a run of its own.
 */
export interface CallNeed extends NeedBase {
  readonly kind: 'call';
  readonly workflow: string;
  readonly args: unknown;
}

/**
 * An `output()` step (A4g.12): publishes a named output. A workflow that declared it waits on this output starts on
 * it (the host dispatches it; nothing polls). Never cached: publishing again is a new output.
 */
export interface OutputNeed extends NeedBase {
  readonly kind: 'output';
  readonly name: string;
  readonly value: unknown;
}

export type WorkflowNeed = AgentNeed | VerifyNeed | AskNeed | WaitNeed | CallNeed | OutputNeed;
export type NeedKind = WorkflowNeed['kind'];

export interface AgentStepResult {
  readonly text: string;
  readonly tier: Tier;
  readonly modelId: string;
}
export interface VerifyStepResult {
  readonly ok: boolean;
  readonly exitCode: number;
  /** The tail of its output. */
  readonly output: string;
}
export interface AskStepResult {
  readonly answer: string;
}
export interface WaitStepResult {
  readonly waitedMs: number;
}
export interface CallStepResult {
  readonly runId: string;
  readonly status: RunStatus;
  readonly result: unknown;
}
export interface OutputStepResult {
  /** The published output's id (the host's record). */
  readonly outputId: string;
  /** How many waiting workflows it started. */
  readonly started: number;
}
export type StepResult =
  AgentStepResult | VerifyStepResult | AskStepResult | WaitStepResult | CallStepResult | OutputStepResult;

/** How a loop ended, as the driver reports it. */
export type LoopStop = 'condition' | 'max-rounds' | 'converged' | 'items-done';

export interface LoopReport {
  readonly loop: LoopKind;
  readonly id: string;
  readonly path: StepPath;
  readonly rounds: number;
  readonly max: number;
  readonly stopped: LoopStop;
  /** A converge loop that used every round without converging: the supervisor treats it as stuck. */
  readonly stuck: boolean;
}

/** One pass of the script in its sandbox. */
export type DriverOutput =
  | { readonly status: 'done'; readonly result: unknown; readonly loops: readonly LoopReport[] }
  | { readonly status: 'suspended'; readonly needs: readonly WorkflowNeed[]; readonly loops: readonly LoopReport[] }
  | { readonly status: 'failed'; readonly error: string; readonly loops: readonly LoopReport[] };

/** What the script reads on each pass: its arguments and every step answered so far, by step key. */
export interface DriverInput {
  readonly args: unknown;
  readonly journal: Readonly<Record<string, StepResult>>;
  /** Frozen time and the random seed: the same pass twice behaves the same. */
  readonly now: number;
  readonly seed: number;
}

/** Why a run was refused or parked rather than run. */
export type RefusalCode =
  | 'not-a-sandbox'
  | 'no-tier'
  | 'unknown-tier'
  | 'frontier-in-loop'
  | 'frontier-budget'
  | 'loop-max-missing'
  | 'loop-over-max'
  | 'loop-max-changed'
  | 'duplicate-step'
  | 'bad-need'
  | 'too-many-passes'
  | 'journal-too-large'
  | 'script-too-large'
  | 'undeclared-call'
  | 'undeclared-output'
  | 'tier-not-allowed'
  | 'loop-over-harness'
  | 'agent-step-budget';

export interface WorkflowRefusal {
  readonly code: RefusalCode;
  readonly stepKey: string | null;
  readonly detail: string;
}

/** One step as the run recorded it. */
export interface StepRecord {
  readonly key: string;
  readonly kind: NeedKind;
  readonly tier: Tier | null;
  /** `cached`: answered from an earlier run; `ran`: run now; `waiting`: an unanswered question. */
  readonly outcome: 'cached' | 'ran' | 'waiting' | 'failed';
  readonly ms: number;
}

export type RunStatus = 'done' | 'failed' | 'refused' | 'waiting';

export interface WorkflowRun {
  readonly status: RunStatus;
  readonly result: unknown;
  readonly error: string | null;
  readonly refusal: WorkflowRefusal | null;
  readonly steps: readonly StepRecord[];
  readonly loops: readonly LoopReport[];
  readonly passes: number;
}

/** Events a host may show live (the canvas) or hand to the supervisor (`loop.stuck`). */
export type WorkflowEvent =
  | { readonly type: 'step.started'; readonly key: string; readonly kind: NeedKind; readonly tier: Tier | null }
  | { readonly type: 'step.finished'; readonly record: StepRecord }
  | { readonly type: 'loop.stuck'; readonly loop: LoopReport }
  | { readonly type: 'refused'; readonly refusal: WorkflowRefusal };
