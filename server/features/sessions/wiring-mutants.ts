/**
 * The session wiring's planted faults, for verify-session-checks (./verify-session-checks.test.ts) only: each turns one
 * piece of a live session's wiring off, and the proof must fail for it. Never set outside a proof.
 *
 *   checkBudgetOff   the check budget's decorators and tool are not attached (no plan, an undecorated reviewer)
 *   coEditOff        the co-edit folder is not attached
 *   guardDropped     the turn's tool host is not wrapped by the co-editing write guard
 *   definitionUnbudgeted  the done verifier loads the stored definition as it is, not through the check budget
 *   noSplit          the supervisor's split step never runs (subagents of one feature on one file share nothing)
 */
import type { AppServices } from '../../core/module.ts';

export type SessionWiringMutant = 'checkBudgetOff' | 'coEditOff' | 'guardDropped' | 'definitionUnbudgeted' | 'noSplit';

const mutants = new WeakMap<AppServices, SessionWiringMutant>();

export function setSessionWiringMutant(services: AppServices, mutant: SessionWiringMutant | null): void {
  if (mutant === null) mutants.delete(services);
  else mutants.set(services, mutant);
}

export const wiringMutant = (services: AppServices): SessionWiringMutant | null => mutants.get(services) ?? null;
