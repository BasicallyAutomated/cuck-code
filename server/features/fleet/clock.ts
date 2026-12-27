/**
 * What the fleet's clock does (./service.ts calls these every second, tests call them with a fake time):
 *   - on each new minute, every machine's schedule is evaluated and its admission given the reservation in force
 *     (./schedule.ts); a running job is never touched, a smaller budget only stops new admissions;
 *   - each machine is sampled at its tier (./history.ts), and each sample feeds the pressure ladder (./ladder.ts),
 *     whose actions go through the machine's job control (./controls.ts).
 */
import type { FleetEndReason } from '../../../src/api/contract/index.ts';
import type { Reservation } from './admission.ts';
import { runLadderActions } from './controls.ts';
import { samplingInterval, type FleetEventKind } from './history.ts';
import { readStats, type MachineState } from './machine.ts';
import { effectiveReservation } from './schedule.ts';

export type EventSink = (
  machine: MachineState,
  kind: FleetEventKind,
  jobId: string | null,
  detail: Readonly<Record<string, string | number | null>>,
) => void;

const same = (a: Reservation | null, b: Reservation | null): boolean =>
  a === b ||
  (a !== null && b !== null && a.memoryBytes === b.memoryBytes && a.cores === b.cores && a.maxJobs === b.maxJobs);

/** Gives each machine the reservation its schedule says for `now`; answers whether anything changed. */
export function applySchedules(machines: Iterable<MachineState>, now: Date, event: EventSink, force = false): boolean {
  let changed = false;
  for (const machine of machines) {
    const effective = effectiveReservation(machine.base, machine.schedule, now);
    const current = machine.admission.snapshot().reservation;
    if (!force && machine.windowId === effective.windowId && same(current, effective.reservation)) continue;
    const newWindow = machine.windowId !== effective.windowId;
    machine.windowId = effective.windowId;
    machine.admission.setReservation(effective.reservation, effective.ceiling);
    if (newWindow) event(machine, 'schedule', null, { window: effective.windowId });
    changed = true;
  }
  return changed;
}

export interface SampleEffects {
  readonly nowMs: number;
  readonly ended: (machine: MachineState, jobId: string, end: FleetEndReason) => void;
}

/** Reads the machine, records the sample, and runs the ladder on it. Answers whether the ladder acted. */
export async function sampleMachine(machine: MachineState, effects: SampleEffects): Promise<boolean> {
  const stats = await readStats(machine);
  const snapshot = machine.admission.snapshot();
  const appBytes = [...machine.measured.values()].reduce((sum, bytes) => sum + bytes, 0);
  machine.history.record({
    atMs: effects.nowMs,
    appBytes,
    otherBytes: Math.max(0, stats.totalBytes - stats.availableBytes - appBytes),
    reservedBytes: snapshot.reserved.memoryBytes,
    someAvg10: stats.someAvg10,
  });
  const actions = machine.ladder.observe(stats, snapshot.running, effects.nowMs);
  if (actions.length === 0) return false;
  await runLadderActions(machine, actions, stats.someAvg10, {
    nowMs: effects.nowMs,
    ended: (jobId, end) => {
      effects.ended(machine, jobId, end);
    },
  });
  return true;
}

/** Whether a machine is due a sample at `nowMs` under its tier. */
export function sampleDue(machine: MachineState, nowMs: number): boolean {
  if (machine.stats === null) return false;
  const snapshot = machine.admission.snapshot();
  const interval = samplingInterval({
    watchedUntilMs: machine.watchedUntilMs,
    nowMs,
    running: snapshot.running.length,
    reserved: snapshot.reservation !== null,
  });
  return machine.history.due(nowMs, interval);
}
