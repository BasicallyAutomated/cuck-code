/**
 * The ladder router on a decision model (2026-11-24): the open entries become the choices, the task the state,
 * and the answer is an entry id with a confidence. A confidence under the threshold, a failure or an off-list answer
 * gives null, so the caller asks the ordinary router model (and then the rules) exactly as without a decision model.
 */
import type { Catalogue } from './catalogue.ts';
import type { DecisionPort } from './decision.ts';
import { entryOpen, tierOfEntry, type Ladder, type LadderGate } from './ladder.ts';
import { ROUTER_TASK_CHARS, type RouterAnswer, type RouterTask } from './ladder-router.ts';

/** How long the Auto pick waits for the decision model before it falls back to the default entry. */
export const ROUTER_DEADLINE_MS = 10_000;

/** Below this the decision model's answer is not used (owner default). */
export const DECISION_CONFIDENCE_DEFAULT = 0.8;

export interface DecisionRouterAnswer extends RouterAnswer {
  readonly confidence: number;
}

export async function decisionRouterAnswer(
  port: DecisionPort,
  ladder: Ladder,
  catalogue: Catalogue,
  task: RouterTask,
  options: {
    readonly gate?: LadderGate;
    readonly threshold?: number;
    readonly signal?: AbortSignal;
    /** Default ROUTER_DEADLINE_MS. */
    readonly deadlineMs?: number;
  } = {},
): Promise<DecisionRouterAnswer | null> {
  const gate = options.gate ?? {};
  const threshold = options.threshold ?? DECISION_CONFIDENCE_DEFAULT;
  const choices = ladder.entries.flatMap((value) => {
    if (!entryOpen(value, catalogue, gate)) return [];
    const examples = value.examples.length === 0 ? '' : ` Examples: ${value.examples.join('; ')}.`;
    const name = catalogue.get(value.modelId)?.displayName ?? value.modelId;
    return [
      {
        id: value.id,
        description: `${name}, ${value.effort} effort (${tierOfEntry(value, catalogue) ?? 'unknown'} tier). Use for: ${value.description}${examples}`,
      },
    ];
  });
  if (choices.length < 2) return null;
  const words = task.task.length > ROUTER_TASK_CHARS ? `${task.task.slice(0, ROUTER_TASK_CHARS)} [cut]` : task.task;
  try {
    const result = await port.decide(
      {
        question:
          'Which entry should do this task? Pick the SIMPLEST entry that can do it well; a stronger entry costs more ' +
          'and is kept for work only it can do.',
        context: `Worker: ${task.role}\nTitle: ${task.title}\nPaths: ${task.paths.slice(0, 40).join(', ') || 'not known'}\nTask:\n${words}`,
        choices,
      },
      // Bounded: the pick runs before the turn starts, so a decision model that never answers must not hold it
      // (it falls back to the ladder's default, as any failure here does).
      options.signal === undefined
        ? AbortSignal.timeout(options.deadlineMs ?? ROUTER_DEADLINE_MS)
        : AbortSignal.any([options.signal, AbortSignal.timeout(options.deadlineMs ?? ROUTER_DEADLINE_MS)]),
    );
    if (result.confidence < threshold) return null;
    return {
      entryId: result.choiceId,
      reason: `decision model, ${String(Math.round(result.confidence * 100))}% sure`,
      confidence: result.confidence,
    };
  } catch {
    return null;
  }
}
