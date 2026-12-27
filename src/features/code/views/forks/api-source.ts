/**
 * The Forks tab's source over the api (A5.7, A5.13): the contract's lineage, fork and replay endpoints shaped into
 * ./source.ts's views (presence and handoffs were the old hosted build's, removed in L.11). A refusal the server names (`conflict` whose message is the reason's key,
 * or `not_found` for a session or offer the caller may not see) comes back as that reason; anything else rejects.
 */
import type { ApiClient } from '../../../../api/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import type { Refusal, WorkTogetherSource } from './source.ts';

const FORK_REASONS = ['no_session', 'no_turn', 'no_step'] as const;

/** The refusal an api error names, or the error itself again (an outage is not a refusal). */
function refusalOf<R extends string>(error: unknown, known: readonly R[], missing: R): Refusal<R> {
  const body = toApiErrorBody(error);
  if (body.code === 'not_found') return { ok: false, reason: missing };
  const reason = known.find((key) => body.message === key);
  if (body.code === 'conflict' && reason !== undefined) return { ok: false, reason };
  throw error;
}

export interface ApiSourceOptions {
  readonly api: ApiClient;
  /** The project the tab shows (kept for callers; nothing here is per project since presence went, L.11). */
  readonly projectId: string;
  /** A step's turn as the list names it ("Turn 2"). */
  readonly turnLabel: (turnNumber: number) => string;
}

export function apiWorkTogetherSource({ api, turnLabel }: ApiSourceOptions): WorkTogetherSource {
  /** The replay models' names, as the last lineage read listed them. */
  const modelNames = new Map<string, string>();
  return {
    // The app is one person (L.11: presence and handoffs went with the old hosted build): nobody else is here, there is no
    // colleague to hand to, and no offer can arrive.
    together() {
      return Promise.resolve({ people: [], colleagues: [], incoming: null });
    },
    offer() {
      return Promise.resolve({ ok: false, reason: 'self' } as const);
    },
    accept() {
      return Promise.resolve({ ok: false, reason: 'no_offer' } as const);
    },
    decline() {
      return Promise.resolve();
    },
    async forks(sessionId) {
      const lineage = await api.getCodeSessionLineage(sessionId);
      for (const model of lineage.models) modelNames.set(model.id, model.name);
      return {
        steps: lineage.steps.map((step) => ({
          turnId: step.turnId,
          turnLabel: turnLabel(step.turnNumber),
          stepIndex: step.stepIndex,
          tool: step.tool,
          effect: step.effect,
        })),
        // The list is of forks; a replay names no step (it ran from the whole recording).
        forks: lineage.children.flatMap((child) =>
          child.kind === 'fork' && child.fromStepIndex !== null
            ? [{ sessionId: child.sessionId, title: child.title, fromStepIndex: child.fromStepIndex }]
            : [],
        ),
        replays: lineage.children.flatMap((child) =>
          child.kind === 'replay'
            ? [
                {
                  sessionId: child.sessionId,
                  title: child.title,
                  modelName: child.modelId === null ? null : (modelNames.get(child.modelId) ?? child.modelId),
                  matched: child.matched,
                },
              ]
            : [],
        ),
        models: lineage.models,
      };
    },
    async fork(sessionId, turnId, stepIndex) {
      try {
        const forked = await api.forkCodeSession(sessionId, { turnId, stepIndex });
        return { ok: true, title: forked.title };
      } catch (error) {
        return refusalOf(error, FORK_REASONS, 'no_session');
      }
    },
    async replay(sessionId, modelId, onUnmatched) {
      const replayed = await api.replayCodeSession({
        sourceSessionId: sessionId,
        untilTurnId: null,
        untilStepIndex: null,
        modelId,
        prompt: null,
        onUnmatched,
      });
      return {
        modelName: modelNames.get(replayed.modelId) ?? modelNames.get(modelId) ?? replayed.modelId,
        matched: replayed.matched,
        writesAnswered: replayed.writesAnswered,
        stopped: replayed.stoppedAt !== null,
      };
    },
  };
}
