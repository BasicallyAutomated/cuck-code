/**
 * The schedules module's per-server wiring: how often its tick runs, what a run of each non-prompt kind does (the
 * dependency watch registers its own, ../dependency-watch/module.ts), and the verifier's seams. Tests swap pieces in
 * with `configureSchedules` before the server is ready.
 */
import type { CodeScheduleKind } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import type { RunContext } from '../work-queue/runner.ts';
import type { ScheduleRow, ScheduleRunRow } from './repo.ts';
import type { ScheduleDeps } from './service.ts';

/** What a fired slot of a schedule of that kind does, as its person (the prompt kind is ./executor.ts's own). */
export type ScheduleAction = (context: RunContext, schedule: ScheduleRow, run: ScheduleRunRow) => Promise<void>;

export interface SchedulesConfig {
  readonly tickMs: number;
  readonly actions: ReadonlyMap<Exclude<CodeScheduleKind, 'prompt'>, ScheduleAction>;
  /** Test seams: the verifier swaps in broken decisions to prove its checks fail. Never set by the app. */
  readonly decide?: ScheduleDeps['decide'];
}

const states = new WeakMap<AppServices, SchedulesConfig>();

export function schedulesOf(services: AppServices): SchedulesConfig {
  let state = states.get(services);
  if (state === undefined) {
    state = { tickMs: 30_000, actions: new Map() };
    states.set(services, state);
  }
  return state;
}

export function configureSchedules(services: AppServices, change: Partial<SchedulesConfig>): void {
  states.set(services, { ...schedulesOf(services), ...change });
}

/** Registers what a run of `kind` does on this server (the last registration wins). */
export function setScheduleAction(
  services: AppServices,
  kind: Exclude<CodeScheduleKind, 'prompt'>,
  action: ScheduleAction,
): void {
  const actions = new Map(schedulesOf(services).actions);
  actions.set(kind, action);
  configureSchedules(services, { actions });
}
