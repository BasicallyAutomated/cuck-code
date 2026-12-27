/**
 * Fork a session from any step (A5.13): a NEW session holding the conversation up to and including that step, so a
 * person can take a different road from there. Nothing of the source changes. The fork's mode is the source's, held
 * to the forker's own ceiling (a fork never grants more than the person may use).
 *
 * The fork's last turn is cut after the chosen step and saved as `stopped`, so the next message starts a new turn
 * from there. Files are not copied: a fork restores nothing by itself (rewind is A2.16; a checkpoint on the cut turn
 * is how a person takes the files back).
 */
import { type AgentSession, type Mode, type SessionStorePort, type Step, type Turn } from '@cuckcode/agent-runtime';
import { lowerMode } from '../../core/modes.ts';
import { MAX_TURNS } from './recordings.ts';

export interface ForkRequest {
  readonly sourceSessionId: string;
  /** The turn the fork point is in. */
  readonly turnId: string;
  /** Keep this step and the ones before it; null: the whole turn. */
  readonly stepIndex: number | null;
  /** The most the forker may use: the fork's mode is held to it. */
  readonly modeCeiling: Mode;
  readonly title?: string;
}

export type ForkOutcome =
  | { readonly ok: true; readonly session: AgentSession; readonly turns: number; readonly steps: number }
  | { readonly ok: false; readonly reason: 'no_session' | 'no_turn' | 'no_step' };

/** A turn cut after `stepIndex` (or whole): what the fork carries of its last turn. */
export function cutTurn(turn: Turn, stepIndex: number | null): Turn | null {
  if (stepIndex === null) return turn;
  // A step the turn does not have is refused, never read as "everything up to there".
  if (!turn.steps.some((step) => step.index === stepIndex)) return null;
  const steps: readonly Step[] = turn.steps.filter((step) => step.index <= stepIndex);
  if (steps.length === turn.steps.length) return turn;
  return { ...turn, steps, status: 'stopped', error: null };
}

export async function forkSession(
  store: SessionStorePort,
  request: ForkRequest,
  newId: () => string,
): Promise<ForkOutcome> {
  const source = await store.getSession(request.sourceSessionId);
  if (source === null) return { ok: false, reason: 'no_session' };
  const turns = await store.listTurns(source.id, { limit: MAX_TURNS });
  const at = turns.findIndex((turn) => turn.id === request.turnId);
  const found = turns[at];
  if (found === undefined) return { ok: false, reason: 'no_turn' };
  const last = cutTurn(found, request.stepIndex);
  if (last === null) return { ok: false, reason: 'no_step' };
  const kept = [...turns.slice(0, at), last];
  const session = await store.createSession({
    projectId: source.projectId,
    profile: source.profile,
    mode: lowerMode(source.mode, request.modeCeiling),
    title: request.title ?? `${source.title} (fork)`,
    parentId: null,
    subagent: null,
  });
  let steps = 0;
  for (const turn of kept) {
    steps += turn.steps.length;
    await store.saveTurn({ ...turn, id: newId(), sessionId: session.id });
  }
  return { ok: true, session, turns: kept.length, steps };
}
