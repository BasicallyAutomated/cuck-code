/**
 * The supervisor's per-server wiring: the rules its checks follow, what each rung does, and the judgment port. One
 * per app (keyed by its services, like the queue's state), so verify-supervisor can swap any of them for a mutant
 * or a stand-in without a second server seeing it.
 */
import type { AppServices } from '../../core/module.ts';
import { serverEffects, type SupervisorEffects } from './effects.ts';
import { serverJudgment, type JudgmentPort } from './judgment.ts';
import { SUPERVISOR_RULES, type SupervisorRules } from './rules.ts';

export interface SupervisorState {
  rules: SupervisorRules;
  effects: SupervisorEffects;
  /** Null: no judgment on this server (the mechanical checks still run). */
  judgment: JudgmentPort | null;
}

const states = new WeakMap<AppServices, SupervisorState>();

export function supervisorOf(services: AppServices): SupervisorState {
  let state = states.get(services);
  if (state === undefined) {
    state = { rules: SUPERVISOR_RULES, effects: serverEffects(services), judgment: serverJudgment(services) };
    states.set(services, state);
  }
  return state;
}

export function configureSupervisor(services: AppServices, change: Partial<SupervisorState>): void {
  Object.assign(supervisorOf(services), change);
}
