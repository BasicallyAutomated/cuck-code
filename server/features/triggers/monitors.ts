/**
 * Monitors (A2b.6): each check of a monitor's target is healthy or not. A run of `debounce` failed checks in a row is
 * a failing CONDITION, and the monitor fires once for it (event key `monitor:<episode>`): further failures of the same
 * condition fire nothing. A healthy check ends the condition, so the next failure is a new episode. A healthy target
 * starts nothing. The state moves with a compare-and-swap on the last check, so two servers checking at once fire
 * once (the firing's unique key backs that up).
 */
import type { MonitorCheck } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { principalForRun } from '../work-queue/principal.ts';
import { fireTrigger } from './fire.ts';
import { probe, type MonitorProbes, type ProbeResult } from './probes.ts';
import { triggersDb, type TriggerRow, type TriggersDb } from './repo.ts';
import { triggersOf } from './state.ts';

export interface MonitorState {
  readonly failures: number;
  readonly episode: number;
  readonly fired: boolean;
}

export interface MonitorStep {
  readonly next: MonitorState;
  /** The episode to fire for now, or null. */
  readonly fire: number | null;
}

/** Pure: what one check does to the monitor's state. */
export function stepMonitor(state: MonitorState, healthy: boolean, debounce: number): MonitorStep {
  if (healthy) {
    const ended = state.failures > 0 || state.fired;
    return { next: { failures: 0, episode: ended ? state.episode + 1 : state.episode, fired: false }, fire: null };
  }
  const failures = state.failures + 1;
  if (!state.fired && failures >= debounce) {
    return { next: { failures, episode: state.episode, fired: true }, fire: state.episode };
  }
  return { next: { failures, episode: state.episode, fired: state.fired }, fire: null };
}

export const monitorKey = (episode: number): string => `monitor:${String(episode)}`;

/** Whether `row` (a monitor) is due a check at `now`. */
export function monitorDue(row: TriggerRow, everySeconds: number, now: Date): boolean {
  return row.monitor_checked_at === null || now.getTime() - row.monitor_checked_at.getTime() >= everySeconds * 1000;
}

async function saveState(
  db: TriggersDb,
  row: TriggerRow,
  next: MonitorState,
  result: ProbeResult,
  now: Date,
): Promise<boolean> {
  let query = db
    .updateTable('automation_triggers')
    .set({
      monitor_failures: next.failures,
      monitor_episode: next.episode,
      monitor_fired: next.fired,
      monitor_healthy: result.healthy,
      monitor_checked_at: now,
      updated_at: now,
    })
    .where('id', '=', row.id);
  query =
    row.monitor_checked_at === null
      ? query.where('monitor_checked_at', 'is', null)
      : query.where('monitor_checked_at', '=', row.monitor_checked_at);
  const updated = await query.executeTakeFirst();
  return updated.numUpdatedRows > 0n;
}

/** Checks one monitor and settles its state; answers whether it fired. System scope: no request is behind it. */
export async function checkMonitor(
  services: AppServices,
  probes: MonitorProbes,
  row: TriggerRow,
  monitor: { readonly check: MonitorCheck; readonly debounce: number },
  signal: AbortSignal,
): Promise<boolean> {
  const now = services.now();
  const principal = await principalForRun(services, { userId: row.user_id, orgId: row.org_id }, `monitor:${row.id}`);
  const result = await probe(probes, triggersOf(services).urlRules, principal, row.project_id, monitor.check, signal);
  const step = (triggersOf(services).decide?.step ?? stepMonitor)(
    { failures: row.monitor_failures, episode: row.monitor_episode, fired: row.monitor_fired },
    result.healthy,
    monitor.debounce,
  );
  if (step.fire === null) {
    await saveState(triggersDb(services.db), row, step.next, result, now);
    return false;
  }
  const firing = await fireTrigger(
    services,
    row,
    monitorKey(step.fire),
    { check: monitor.check.kind, detail: result.detail, failures: step.next.failures },
    (trx) => saveState(trx, row, step.next, result, now),
  );
  // This episode fired before (a crash between the firing and the state): record the state, fire nothing more.
  if (firing === null) await saveState(triggersDb(services.db), row, step.next, result, now);
  return firing !== null;
}
