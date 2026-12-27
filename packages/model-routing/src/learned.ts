/**
 * Learned routing (A4b.10; DESIGN § Long-horizon › Additions 10, § Choosing the model for each job › Moving back
 * down): what each ladder entry (or model) has actually managed, per task kind, from the cost ledger and the task
 * OUTCOMES — a verifier passed or failed, a person accepted the work or undid it — and the entry the next similar task
 * starts from. Pure: the host reads the rows and calls these.
 *
 *   - one TASK is one vote: every outcome of a task is folded into one verdict before anything is counted, and an
 *     undo beats everything (the work was taken back), then a failed verifier, then an accept or a pass
 *   - rates are PER TASK KIND, never pooled: a model that is good at look-ups is not thereby good at features
 *   - a kind (or subject) with no tasks is a GAP, never 0%: "no evidence" and "always fails" are opposite answers
 *   - the learned start is the SIMPLEST open entry whose rate for this kind clears the threshold on enough tasks; with
 *     no such entry the router (and the rules) decide as before
 *   - a HELD model (an evaluation caught it worse than the trusted one) leaves the list until a person accepts it
 */
import type { Catalogue } from './catalogue.ts';
import { assignEntry, type AssignInput } from './ladder-router.ts';
import { assignmentAt, entryOpen, type Ladder, type LadderAssignment, type LadderGate } from './ladder.ts';

/** What became of a task's work. */
export type RoutingOutcome = 'verifier-passed' | 'verifier-failed' | 'accepted' | 'undone';
export const ROUTING_OUTCOMES: readonly RoutingOutcome[] = ['verifier-passed', 'verifier-failed', 'accepted', 'undone'];

/** One outcome of one task, with what ran it and what its calls cost (the ledger's rows for that task). */
export interface RoutingObservation {
  readonly taskId: string;
  readonly modelId: string;
  /** The ladder entry it ran on; null for work outside the ladder (a chain's model). */
  readonly entryId: string | null;
  /** What kind of work (the runtime's task kinds: `feature`, `explore`, `verify`…). */
  readonly taskKind: string;
  readonly outcome: RoutingOutcome;
  /** The task's priced spend from the ledger; null when a call of it had no known price (never counted as $0). */
  readonly costUsd: number | null;
}

/** A task's one verdict from all its outcomes: an undo beats everything, then a failed verifier. */
export function taskVerdict(outcomes: readonly RoutingOutcome[]): 'success' | 'failure' | null {
  if (outcomes.length === 0) return null;
  if (outcomes.includes('undone')) return 'failure';
  if (outcomes.includes('verifier-failed')) return 'failure';
  return 'success';
}

/** One subject (an entry id, else a model id) on one task kind. */
export interface LearnedCell {
  readonly subject: string;
  readonly modelId: string;
  readonly entryId: string | null;
  readonly taskKind: string;
  readonly tasks: number;
  readonly successes: number;
  readonly failures: number;
  /** successes / tasks; a cell always has at least one task. */
  readonly rate: number;
  /** The priced spend of its tasks, or null when none was priced. */
  readonly costUsd: number | null;
  /** Tasks whose cost is not known (never folded in as $0). */
  readonly unpricedTasks: number;
}

export interface LearnedRoutes {
  readonly cells: readonly LearnedCell[];
}

/** The key a task is counted under: its entry when it ran on the ladder, else its model. */
export const subjectOf = (observation: Pick<RoutingObservation, 'entryId' | 'modelId'>): string =>
  observation.entryId ?? observation.modelId;

/** Success rates per subject and task kind, one vote per task. */
export function learnRates(observations: readonly RoutingObservation[]): LearnedRoutes {
  const tasks = new Map<string, { first: RoutingObservation; outcomes: RoutingOutcome[]; cost: number | null }>();
  for (const observation of observations) {
    const key = `${observation.taskId}\0${subjectOf(observation)}\0${observation.taskKind}`;
    const task = tasks.get(key) ?? { first: observation, outcomes: [], cost: observation.costUsd };
    task.outcomes.push(observation.outcome);
    if (observation.costUsd === null) task.cost = null;
    tasks.set(key, task);
  }
  const cells = new Map<string, { first: RoutingObservation; ok: number; bad: number; cost: number; priced: number }>();
  for (const task of tasks.values()) {
    const verdict = taskVerdict(task.outcomes);
    if (verdict === null) continue;
    const key = `${subjectOf(task.first)}\0${task.first.taskKind}`;
    const cell = cells.get(key) ?? { first: task.first, ok: 0, bad: 0, cost: 0, priced: 0 };
    if (verdict === 'success') cell.ok += 1;
    else cell.bad += 1;
    if (task.cost !== null) {
      cell.cost += task.cost;
      cell.priced += 1;
    }
    cells.set(key, cell);
  }
  return {
    cells: [...cells.values()]
      .map(({ first, ok, bad, cost, priced }): LearnedCell => {
        const total = ok + bad;
        return {
          subject: subjectOf(first),
          modelId: first.modelId,
          entryId: first.entryId,
          taskKind: first.taskKind,
          tasks: total,
          successes: ok,
          failures: bad,
          rate: ok / total,
          costUsd: priced === 0 ? null : Math.round(cost * 1e6) / 1e6,
          unpricedTasks: total - priced,
        };
      })
      .sort((a, b) => a.subject.localeCompare(b.subject) || a.taskKind.localeCompare(b.taskKind)),
  };
}

/** A subject's rate on a kind, or why there is none. */
export type LearnedRate =
  | { readonly kind: 'rate'; readonly rate: number; readonly tasks: number; readonly successes: number }
  | { readonly kind: 'gap'; readonly reason: 'no-tasks'; readonly message: string };

export function rateOf(learned: LearnedRoutes, subject: string, taskKind: string): LearnedRate {
  const cell = learned.cells.find((value) => value.subject === subject && value.taskKind === taskKind);
  if (cell === undefined)
    return { kind: 'gap', reason: 'no-tasks', message: `no ${taskKind} task has run on ${subject} yet` };
  return { kind: 'rate', rate: cell.rate, tasks: cell.tasks, successes: cell.successes };
}

export interface LearnedStartOptions {
  /** The fewest tasks of a kind before a rate is trusted. */
  readonly minTasks: number;
  /** The rate an entry must reach to start a task of that kind. */
  readonly threshold: number;
}

export const LEARNED_START: LearnedStartOptions = { minTasks: 3, threshold: 0.8 };

export interface LearnedStart {
  readonly index: number;
  readonly entryId: string;
  readonly rate: number;
  readonly tasks: number;
  readonly reason: string;
}

/** The simplest open entry that has done this kind of task well enough often enough; null: no evidence decides. */
export function learnedStart(
  ladder: Ladder,
  catalogue: Catalogue,
  learned: LearnedRoutes,
  taskKind: string,
  gate: LadderGate = {},
  options: LearnedStartOptions = LEARNED_START,
): LearnedStart | null {
  for (const [index, entry] of ladder.entries.entries()) {
    if (!entryOpen(entry, catalogue, gate)) continue;
    const rate = rateOf(learned, entry.id, taskKind);
    if (rate.kind !== 'rate' || rate.tasks < options.minTasks || rate.rate < options.threshold) continue;
    const percent = Math.round(rate.rate * 100);
    return {
      index,
      entryId: entry.id,
      rate: rate.rate,
      tasks: rate.tasks,
      reason: `learned: ${entry.id} passed ${String(percent)}% of ${String(rate.tasks)} ${taskKind} tasks`,
    };
  }
  return null;
}

/** The list without the entries of held models (an evaluation caught them; a person has not accepted them). */
export function withoutHeld(ladder: Ladder, held: ReadonlySet<string>): Ladder {
  return { entries: ladder.entries.filter((entry) => !held.has(entry.modelId)) };
}

/** What the router is given for one task, plus its kind (what learned routing looks rates up by). */
export type LearnedAssignInput = AssignInput & { readonly taskKind?: string | null };

/**
 * `assignEntry` with the learned start in front: a person's pick still wins, and with routing off the agent's open
 * pick stands; otherwise a task of a kind with evidence starts at its learned entry, not at the router's guess or at
 * the entry the last task of the kind ended on. No evidence, or no kind: the router and the rules decide as before.
 */
export function learnedAssignEntry(
  learned: LearnedRoutes,
  options: LearnedStartOptions = LEARNED_START,
  base: typeof assignEntry = assignEntry,
): (input: LearnedAssignInput) => LadderAssignment | null {
  return (input) => {
    const kind = input.taskKind ?? null;
    if (kind === null || input.personPick !== null) return base(input);
    const gate = input.gate ?? {};
    if (input.mode === 'off' && input.agentPick !== null) {
      const picked = input.ladder.entries.find((entry) => entry.id === input.agentPick);
      if (picked !== undefined && entryOpen(picked, input.catalogue, gate)) return base(input);
    }
    const start = learnedStart(input.ladder, input.catalogue, learned, kind, gate, options);
    if (start === null) return base(input);
    return assignmentAt(input.ladder, input.catalogue, start.index, 'rule', start.reason) ?? base(input);
  };
}
