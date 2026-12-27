/**
 * The escalation ladder (DESIGN § The supervisor › What it does), pure: nudge → restart from the checkpoint → the
 * next stronger model → pause → reassign or notify. The first sign of trouble is a nudge; while the trouble lasts,
 * each `escalateAfterMinutes` takes the NEXT rung (the contract's `nextEscalation`), never two at once; the top rung
 * is taken once. A target that recovers goes back to green and starts again from the bottom next time.
 */
import {
  nextEscalation,
  type SupervisorActionKind,
  type SupervisorHealth,
  type SupervisorSignalKind,
} from '@cuckcode/agent-runtime';
import { SUPERVISOR_RULES, type SupervisorRules, type SupervisorThresholds } from './rules.ts';

const MINUTE = 60_000;

export interface LadderState {
  readonly lastAction: SupervisorActionKind | null;
  readonly lastActionAt: number | null;
}

export type LadderDecision =
  | { readonly kind: 'act'; readonly action: SupervisorActionKind }
  /** Trouble, but the last rung was taken too recently (or the top was reached): wait. */
  | { readonly kind: 'wait' }
  /** No trouble: the target is green and its ladder starts again. */
  | { readonly kind: 'clear' };

export function decide(
  state: LadderState,
  troubled: boolean,
  now: number,
  thresholds: SupervisorThresholds,
  rules: SupervisorRules = SUPERVISOR_RULES,
): LadderDecision {
  if (!troubled) return { kind: 'clear' };
  if (state.lastAction === null || state.lastActionAt === null) return { kind: 'act', action: 'nudge' };
  if (state.lastAction === 'reassign') return { kind: 'wait' };
  if (now - state.lastActionAt < thresholds.escalateAfterMinutes * MINUTE) return { kind: 'wait' };
  return { kind: 'act', action: rules.ladderClimbs ? nextEscalation(state.lastAction) : 'nudge' };
}

/** The light: amber while the supervisor is still helping the agent, red once it has paused or handed it on. */
export function healthOf(action: SupervisorActionKind | null): SupervisorHealth {
  if (action === null) return 'green';
  return action === 'pause' || action === 'reassign' ? 'red' : 'amber';
}

/** The rung after `action` when `action` could not be taken (no stronger model in the chain): the one above it. */
export const skipTo = (action: SupervisorActionKind): SupervisorActionKind => nextEscalation(action);

/** The rungs that stop the session's live turn (./effects.ts): its engine's process goes, with all it runs. */
export const STOPS_THE_TURN: ReadonlySet<SupervisorActionKind> = new Set(['restart_from_checkpoint', 'pause']);

/**
 * The rung taken for `action` while the engine's own background agents work (a workflow's lanes, background Agent
 * tasks): never one that stops the turn, which would kill them all with it (2026-11-29: a session's nine-lane
 * workflow died with its stopped turn). The session goes to its person instead (`reassign`: told, with the inbox
 * item), who decides whether to stop it. A nudge and a stronger model stop nothing and are taken as they are.
 */
export function rungWithBackground(action: SupervisorActionKind, background: boolean): SupervisorActionKind {
  return background && STOPS_THE_TURN.has(action) ? 'reassign' : action;
}

/**
 * The rung taken for `action` on `signal`: spend alone (`budget_burn`) is nudged, then goes to the person
 * (`reassign`: told, with the inbox item), never restarted, moved to a stronger (dearer) model or paused
 * (2026-12-20: a Plan-mode chat reading code was stopped and restarted for its spend). Only a reply that is stalled,
 * looping or failing is stopped by the supervisor; money is the person's call.
 */
export function rungForSignal(action: SupervisorActionKind, signal: SupervisorSignalKind): SupervisorActionKind {
  return signal === 'budget_burn' && action !== 'nudge' ? 'reassign' : action;
}
