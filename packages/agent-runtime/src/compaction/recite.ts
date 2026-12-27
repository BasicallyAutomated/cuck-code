/**
 * The recitation trailer (round two's `recitation`, A5.47; docs/architecture/quality-program.md): a few lines added
 * after the last message of ONE model call, never saved, saying where the work stands: the step being worked on,
 * what is still open, the time and the step budget. On a long turn the plan drifts out of the model's attention (Lost
 * in the Middle; Chroma's context rot); reciting it at the END of the context, where attention is strongest, keeps it
 * in view (Manus rewrites its todo list there each step).
 *
 * The facts come from the turn's own steps (the last `todo_write`, the plan tools' answers), plus what a host adds:
 * the list an earlier turn left, the open acceptance items, the turn's step budget. Pure apart from those sources.
 * A plan the person closed (or that finished) is never recited: the steps' newest plan record says so, and so does the
 * loop's `planState` when the plan was closed while the turn ran (2026-11-29: an old plan kept steering a new
 * feature in the same chat). The trailer sits after the cache-stable prefix, so it never costs a cache hit.
 */
import type { ContextShapeInput } from '../quality/ports.ts';
import { isFailureValue } from './mask.ts';
import { latestTodos, type TodoItem } from '../tools/todo/index.ts';
import type { Step } from '../types.ts';

/** A plan step as the trailer names it. */
export interface RecitedPlanStep {
  readonly id: string;
  readonly title: string | null;
  readonly status: string;
}

export interface RecitationFacts {
  /** The task list this turn wrote (its last `todo_write`), or null. */
  readonly todos: readonly TodoItem[] | null;
  /**
   * The list the PREVIOUS turn left with items still open, asked only when this turn wrote none. It is recited as
   * the earlier turn's ("Left open last turn"), never as the current work, and never on its own on a turn's first call.
   */
  readonly earlierTodos: readonly TodoItem[] | null;
  readonly planStep: RecitedPlanStep | null;
  readonly openAcceptance: readonly string[];
  /** Model calls so far this turn (the one about to be made not counted). */
  readonly rounds: number;
  readonly maxRounds: number | null;
  readonly toolCalls: number;
  readonly failedCalls: number;
  readonly elapsedMs: number;
}

export interface RecitationSources {
  /** The turn's step budget (the profile's `maxStepsPerTurn`), or absent. */
  readonly maxRounds?: number;
  /**
   * The task list the session's previous turn left, asked only when this turn wrote none. A list with nothing open
   * is left out (a finished list is not news).
   */
  readonly earlierTodos?: (input: ContextShapeInput) => Promise<readonly TodoItem[] | null>;
  /** Acceptance items not yet passing (their titles). */
  readonly openAcceptance?: (input: ContextShapeInput) => Promise<readonly string[]>;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The open items of a list, or null when nothing in it is open. */
function openOnly(list: readonly TodoItem[] | null): readonly TodoItem[] | null {
  if (list === null) return null;
  const open = list.filter((item) => item.status !== 'completed');
  return open.length === 0 ? null : open;
}

/** A plan record's status that has ended (planning/policy.ts › planEnded). */
const ended = (status: unknown): boolean => status === 'done' || status === 'closed';

/**
 * The plan step being worked on, from the plan tools' answers this turn: the newest `get_plan` record's in-progress
 * (else first pending) step, then every later `update_plan_step` applied over it. A plan that ended (a `get_plan`
 * record that is `done` or `closed`, a `close_plan` that closed it, a `get_plan` that found no open plan) has no step.
 */
export function planStepOf(steps: readonly Step[]): RecitedPlanStep | null {
  const titles = new Map<string, string>();
  const progress = new Map<string, string>();
  let order: string[] = [];
  let seen = false;
  for (const step of steps) {
    if (step.kind !== 'tool') continue;
    // The plan is gone: what the turn read of it before is history.
    const gone =
      (step.call.name === 'get_plan' && !step.outcome.ok && step.outcome.reason === 'gap') ||
      (step.call.name === 'close_plan' && step.outcome.ok) ||
      (step.call.name === 'get_plan' &&
        step.outcome.ok &&
        isRecord(step.outcome.value) &&
        ended(step.outcome.value['status']));
    if (gone) {
      seen = false;
      order = [];
      titles.clear();
      progress.clear();
      continue;
    }
    if (!step.outcome.ok) continue;
    const value = step.outcome.value;
    if (step.call.name === 'get_plan' && isRecord(value) && isRecord(value['document'])) {
      const listed = value['document']['steps'];
      if (!Array.isArray(listed)) continue;
      seen = true;
      order = [];
      titles.clear();
      progress.clear();
      for (const entry of listed) {
        if (!isRecord(entry) || typeof entry['id'] !== 'string') continue;
        order.push(entry['id']);
        if (typeof entry['title'] === 'string') titles.set(entry['id'], entry['title']);
      }
      const marks = value['progress'];
      if (isRecord(marks))
        for (const [id, mark] of Object.entries(marks)) if (typeof mark === 'string') progress.set(id, mark);
    }
    if (step.call.name === 'update_plan_step' && isRecord(value) && typeof value['stepId'] === 'string') {
      seen = true;
      if (!order.includes(value['stepId'])) order.push(value['stepId']);
      if (typeof value['status'] === 'string') progress.set(value['stepId'], value['status']);
    }
  }
  if (!seen) return null;
  const statusOf = (id: string): string => progress.get(id) ?? 'pending';
  const current =
    order.find((id) => statusOf(id) === 'in_progress') ?? order.find((id) => statusOf(id) === 'pending') ?? null;
  if (current === null) return null;
  return { id: current, title: titles.get(current) ?? null, status: statusOf(current) };
}

/** The facts of one call from the turn's steps (pure). */
export function recitationFacts(
  input: Pick<ContextShapeInput, 'steps' | 'startedAt' | 'now'>,
  extra: {
    readonly earlierTodos?: readonly TodoItem[] | null;
    readonly openAcceptance?: readonly string[];
    /** The session's plan is no longer open (closed or finished since the turn read it): its step is not recited. */
    readonly planEnded?: boolean;
  } = {},
  maxRounds: number | null = null,
): RecitationFacts {
  const own = latestTodos(input.steps);
  let rounds = 0;
  let toolCalls = 0;
  let failedCalls = 0;
  for (const step of input.steps) {
    if (step.kind === 'model') rounds += 1;
    else {
      toolCalls += 1;
      if (!step.outcome.ok || isFailureValue(step.outcome.value)) failedCalls += 1;
    }
  }
  return {
    todos: own,
    earlierTodos: own !== null ? null : openOnly(extra.earlierTodos ?? null),
    planStep: extra.planEnded === true ? null : planStepOf(input.steps),
    openAcceptance: extra.openAcceptance ?? [],
    rounds,
    maxRounds,
    toolCalls,
    failedCalls,
    elapsedMs: Math.max(0, input.now - input.startedAt),
  };
}

const MAX_LISTED = 3;

const clip = (text: string, max = 120): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

/** Elapsed time in whole minutes (seconds under one): stable for a minute, so the trailer does not churn every call. */
export function elapsedLabel(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}

/** The trailer's text, or null when there is nothing worth saying (the first call of a turn with no plan). */
export function recitationText(facts: RecitationFacts): string | null {
  const lines: string[] = [];
  const todos = facts.todos ?? [];
  const open = todos.filter((item) => item.status !== 'completed');
  const now = open.find((item) => item.status === 'in_progress') ?? null;
  if (facts.planStep !== null) {
    const title = facts.planStep.title === null ? '' : `: ${clip(facts.planStep.title)}`;
    lines.push(`Plan step: ${facts.planStep.id}${title} (${facts.planStep.status})`);
  }
  if (now !== null) lines.push(`Working on: ${clip(now.content)}`);
  if (todos.length > 0) {
    const next = open.filter((item) => item !== now).slice(0, MAX_LISTED);
    const rest = open.length - (now === null ? 0 : 1) - next.length;
    const tail = next.length === 0 ? '' : `; next: ${next.map((item) => clip(item.content, 60)).join('; ')}`;
    lines.push(
      `Task list: ${String(todos.length - open.length)} of ${String(todos.length)} done${tail}${rest > 0 ? ` (+${String(rest)} more)` : ''}`,
    );
  }
  const earlier = facts.todos === null ? openOnly(facts.earlierTodos) : null;
  if (earlier !== null) {
    const shown = earlier.slice(0, MAX_LISTED).map((item) => clip(item.content, 60));
    const more = earlier.length - shown.length;
    lines.push(
      `Left open last turn (not necessarily this request): ${shown.join('; ')}${more > 0 ? ` (+${String(more)} more)` : ''}`,
    );
  }
  if (facts.openAcceptance.length > 0) {
    const shown = facts.openAcceptance.slice(0, MAX_LISTED).map((title) => clip(title, 60));
    const more = facts.openAcceptance.length - shown.length;
    lines.push(`Acceptance not passing yet: ${shown.join('; ')}${more > 0 ? ` (+${String(more)} more)` : ''}`);
  }
  // On the turn's first call only this turn's own facts count: the request is right above, and an earlier turn's
  // list alone would pull the model back to old work.
  const current = lines.length - (earlier === null ? 0 : 1);
  if (current === 0 && facts.rounds === 0) return null;
  const budget = facts.maxRounds === null ? '' : ` of ${String(facts.maxRounds)}`;
  const failed = facts.failedCalls === 0 ? '' : `, ${String(facts.failedCalls)} failed`;
  lines.push(
    `This turn: ${elapsedLabel(facts.elapsedMs)}, model call ${String(facts.rounds + 1)}${budget}, ${String(facts.toolCalls)} tool call${facts.toolCalls === 1 ? '' : 's'}${failed}`,
  );
  return ['[Where the work stands (a reminder, not a new request)]', ...lines.map((line) => `- ${line}`)].join('\n');
}

/** The trailer for one call: the steps' facts and the host's sources (a failing source is left out). */
export function recitationTrailer(
  sources: RecitationSources = {},
): (input: ContextShapeInput) => Promise<string | null> {
  return async (input) => {
    const ownTodos = latestTodos(input.steps);
    const earlierTodos =
      ownTodos !== null || sources.earlierTodos === undefined
        ? null
        : await sources.earlierTodos(input).catch(() => null);
    const openAcceptance =
      sources.openAcceptance === undefined
        ? []
        : await sources.openAcceptance(input).catch((): readonly string[] => []);
    // Asked only when there is a plan step to repeat: a plan closed while the turn ran is not recited.
    const planEnded =
      input.planState !== undefined &&
      planStepOf(input.steps) !== null &&
      (await input.planState().then(
        (state) => !state.open,
        () => false,
      ));
    return recitationText(
      recitationFacts(input, { earlierTodos, openAcceptance, planEnded }, sources.maxRounds ?? null),
    );
  };
}
