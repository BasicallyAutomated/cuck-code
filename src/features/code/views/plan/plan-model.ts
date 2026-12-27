/**
 * The plan as the transcript carries it (A2.24, A2.29): the latest `plan_step` part per step, in the order the steps
 * first appeared, and the latest `known_unknowns` part of the task. Pure over the agent state's messages.
 */
import type {
  CodeTestRun,
  KnownUnknown,
  KnownUnknownsPart,
  PlanStepPart,
  PlanStepStatus,
} from '../../../../api/contract/index.ts';
import type { AgentState } from '../../state/agent.ts';
import { partsOfType } from '../../state/part-index.ts';
import type { StepStatus } from '@cuckcode/ui';

export interface PlanView {
  readonly planId: string;
  readonly steps: readonly PlanStepPart[];
  readonly done: number;
}

export function planViewOf(state: Pick<AgentState, 'messages'>): PlanView | null {
  const latest = new Map<string, PlanStepPart>();
  let planId: string | null = null;
  for (const message of state.messages) {
    for (const part of partsOfType(message, 'plan_step')) {
      // A new plan (another planId) replaces the old one whole.
      if (planId !== null && part.planId !== planId) latest.clear();
      planId = part.planId;
      latest.set(part.stepId, part);
    }
  }
  if (planId === null) return null;
  const steps = [...latest.values()];
  return { planId, steps, done: steps.filter((step) => step.status === 'done' || step.status === 'skipped').length };
}

export function knownUnknownsOf(state: Pick<AgentState, 'messages'>): KnownUnknownsPart | null {
  return knownUnknownsWithTime(state)?.part ?? null;
}

/** The latest `known_unknowns` part and when the reply that carries it was created. */
export function knownUnknownsWithTime(
  state: Pick<AgentState, 'messages'>,
): { readonly part: KnownUnknownsPart; readonly since: string } | null {
  let found: { part: KnownUnknownsPart; since: string } | null = null;
  for (const message of state.messages) {
    const last = partsOfType(message, 'known_unknowns').at(-1);
    if (last !== undefined) found = { part: last, since: message.createdAt };
  }
  return found;
}

/**
 * The items a passing test run settles: each changed file "no passing test covers", and the tests check's own
 * skip or failure (its name is `tests`, packages/agent-runtime/src/done/tests-verifier.ts and turn-end.ts). That is
 * the engine's own rule: a passing run that is not stale covers every changed file.
 */
const settledByTests = (item: KnownUnknown): boolean =>
  item.kind === 'untested' || (item.kind === 'skipped' && /^tests\b/.test(item.text));

/** The task's verification badge (HW.14): what backed it, `test-since` for a passing run after it, or nothing. */
export type VerificationBadge = 'unverified' | 'test' | 'second_machine' | 'test-since' | null;

export interface UnknownsView {
  /** What is still not verified. */
  readonly items: readonly KnownUnknown[];
  /** A test run that passed after the task: how many passed (it settled the test items), else null. */
  readonly passedSince: number | null;
  readonly badge: VerificationBadge;
  /** The server's line for the badge (what backed it, or what is missing); null without one. */
  readonly reason: string | null;
}

/** The badge for a part's verification; a test run that passed since turns "unverified" into `test-since`. */
function badgeOf(part: KnownUnknownsPart, passed: boolean): Pick<UnknownsView, 'badge' | 'reason'> {
  const verification = part.verification;
  if (verification === undefined) return { badge: null, reason: null };
  if (verification.state === 'verified') return { badge: verification.by ?? 'test', reason: verification.reason };
  return passed ? { badge: 'test-since', reason: null } : { badge: 'unverified', reason: verification.reason };
}

/**
 * The "Not verified" list as it stands now (app hunt 13, overnight 2026-11-19: it kept "tests skipped: no tests ran"
 * and "Untested src/math.ts" after a passing run). A run counts when it passed and started after the task's reply
 * began and after the agent last stopped (`turnEndedAt`, null when no turn ended while this page was open): one
 * started while the agent was still changing files tested an older tree.
 */
export function unknownsNow(
  found: { readonly part: KnownUnknownsPart; readonly since: string },
  run: Pick<CodeTestRun, 'status' | 'startedAt' | 'summary'> | null,
  turnEndedAt: number | null,
): UnknownsView {
  const started = run === null ? Number.NaN : Date.parse(run.startedAt);
  const passed =
    run !== null &&
    run.status === 'passed' &&
    started >= Date.parse(found.since) &&
    (turnEndedAt === null || started >= turnEndedAt);
  if (!passed) return { items: found.part.items, passedSince: null, ...badgeOf(found.part, false) };
  return {
    items: found.part.items.filter((item) => !settledByTests(item)),
    passedSince: run.summary.passed,
    ...badgeOf(found.part, true),
  };
}

const STEP_STATUS: Readonly<Record<PlanStepStatus, StepStatus>> = {
  pending: 'pending',
  in_progress: 'running',
  done: 'done',
  skipped: 'skipped',
  blocked: 'failed',
};
export const stepStatusOf = (status: PlanStepStatus): StepStatus => STEP_STATUS[status];

/** The sections of a plan a person can comment on: its parts, then each step by id. */
export function sectionsOf(plan: {
  readonly document: { readonly steps: readonly { readonly id: string }[] };
}): string[] {
  return ['context', 'decisions', 'steps', 'risks', ...plan.document.steps.map((step) => step.id)];
}
