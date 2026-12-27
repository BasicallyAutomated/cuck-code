/**
 * Lane CONTEXT's wiring (docs/architecture/quality-program.md; A5.47): the context budget's port for one person's
 * sessions. Old tool results are masked (`masking`: packages/agent-runtime/src/compaction/mask.ts) and the recitation
 * trailer is added (`recitation`: compaction/recite.ts), each only while its switch is on (the loop asks them through
 * quality/loop-seams.ts › shapeRound). Neither changes what is saved. Masking waits until a call reaches a share of
 * its model's context window (`maskStartTokens`), read from the server's model catalogue.
 *
 * The trailer's facts are the turn's own steps, the code profile's step budget, and, when this turn has written no
 * task list yet, what the session's PREVIOUS turn left open on its list (read once a turn, as the session's person).
 * Only the turn right before counts: an older list is old work, and reciting it would pull the agent back to it. Nor
 * does a list from before the person closed the session's plan (2026-11-29: moving on to a new feature in the
 * same chat): a plan that ended after that turn started takes its list with it, unless the turn closed it itself before
 * writing the list (`listAfterClose`).
 */
import { randomUUID } from 'node:crypto';
import { contextShapePort } from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { latestTodos, type TodoItem } from '@cuckcode/agent-runtime/tools';
import type { Step } from '@cuckcode/agent-runtime';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { pgSessionStore } from '../../sessions/store.ts';
import type { QualityLane } from './types.ts';

/** Turns read to find the previous one (the newest is usually the running turn itself). */
const EARLIER_TURNS = 3;
/** Turns whose earlier list is remembered (one entry a turn: the earlier turns do not change while it runs). */
const MAX_REMEMBERED = 500;

type PreviousTurn = { readonly startedAt: number; readonly steps: readonly Step[] } | null;
const remembered = new Map<string, Promise<PreviousTurn>>();

/** Whether the turn's newest task list was written after it closed the plan itself (`close_plan`, the person's yes). */
export function listAfterClose(steps: readonly Step[]): boolean {
  const at = (name: string): number =>
    steps.findLastIndex((step) => step.kind === 'tool' && step.call.name === name && step.outcome.ok);
  const closed = at('close_plan');
  return closed !== -1 && at('todo_write') > closed;
}

/**
 * The previous turn's list, unless the session's plan ended after that turn started (`endedAt`, the loop's plan state):
 * then it belongs to the closed plan's work, except a list the turn wrote after closing it.
 */
export function earlierListOf(
  previous: { readonly startedAt: number; readonly steps: readonly Step[] },
  endedAt: number | null,
): readonly TodoItem[] | null {
  if (endedAt !== null && endedAt >= previous.startedAt && !listAfterClose(previous.steps)) return null;
  return latestTodos(previous.steps);
}

/**
 * The task list `principal`'s session's previous turn left (its newest `todo_write`), or null when that turn wrote
 * none or left nothing open: the turn that ended last before this one started, never an older one. The turns are read
 * once a turn; the plan's state at each call that has a list to recite (`earlierListOf`).
 */
export function earlierTodosFor(
  services: AppServices,
  principal: Principal,
): (input: {
  readonly session: { readonly id: string };
  readonly startedAt: number;
  readonly planState?: () => Promise<{ readonly endedAt: number | null }>;
}) => Promise<readonly TodoItem[] | null> {
  const store = pgSessionStore({
    services,
    owner: { userId: principal.userId, orgId: principal.org?.id ?? null },
    newId: randomUUID,
  });
  const previousOf = (input: { readonly session: { readonly id: string }; readonly startedAt: number }) => {
    const key = `${input.session.id}:${String(input.startedAt)}`;
    const known = remembered.get(key);
    if (known !== undefined) return known;
    const read = store.listTurns(input.session.id, { limit: EARLIER_TURNS }).then((turns): PreviousTurn => {
      const previous = turns.filter((turn) => turn.status !== 'running' && turn.startedAt < input.startedAt).at(-1);
      const open = latestTodos(previous?.steps ?? [])?.some((item) => item.status !== 'completed') === true;
      return previous === undefined || !open ? null : previous;
    });
    // A failed read is not remembered: the next call asks again (the trailer leaves the list out meanwhile).
    read.catch(() => remembered.delete(key));
    remembered.set(key, read);
    while (remembered.size > MAX_REMEMBERED) {
      const oldest = remembered.keys().next().value;
      if (oldest === undefined) break;
      remembered.delete(oldest);
    }
    return read;
  };
  return async (input) => {
    const previous = await previousOf(input);
    if (previous === null) return null;
    // Asked at each call (the person may close the plan while the turn runs), only when there is a list to recite.
    const endedAt = input.planState === undefined ? null : (await input.planState()).endedAt;
    return earlierListOf(previous, endedAt);
  };
}

/** A call's model's context window (the router's default model when none was picked); null when not known. */
export const contextWindowOf =
  (services: Pick<AppServices, 'models'>) =>
  (modelId: string | null): number | null =>
    services.models.find(modelId ?? services.models.defaultModelId)?.contextWindow ?? null;

export const contextQuality: QualityLane = (services, principal) => ({
  context: contextShapePort({
    recite: { maxRounds: CODE_PROFILE.maxStepsPerTurn, earlierTodos: earlierTodosFor(services, principal) },
    // HW §4: results are kept whole until a call reaches a share of its model's window (Qwen cleared at 48.7k of 256K).
    contextWindow: contextWindowOf(services),
  }),
});
