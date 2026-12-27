/**
 * Carrying out what the pressure ladder (./ladder.ts) and the board's controls decide on one machine, through its
 * job control (./machine.ts `JobControl`), and recording each step as an event. A machine without a control (or
 * one that cannot freeze) gets a `control-missing` event: the board says it could not act, never that it did.
 */
import type { FleetEndReason } from '../../../src/api/contract/index.ts';
import type { LadderAction } from './ladder.ts';
import type { MachineState } from './machine.ts';

export interface ControlEffects {
  /** A job the ladder or a person stopped: it ends with this reason (the service releases its request). */
  readonly ended: (jobId: string, end: FleetEndReason) => void;
  readonly nowMs: number;
}

async function attempt(
  machine: MachineState,
  what: 'freeze' | 'thaw' | 'stop',
  jobId: string,
  nowMs: number,
): Promise<boolean> {
  const control = machine.control;
  const done = control === null ? false : await control[what](jobId).catch(() => false);
  if (!done) machine.history.event({ atMs: nowMs, kind: 'control-missing', jobId, detail: { action: what } });
  return done;
}

export async function runLadderActions(
  machine: MachineState,
  actions: readonly LadderAction[],
  someAvg10: number | null,
  effects: ControlEffects,
): Promise<void> {
  const atMs = effects.nowMs;
  for (const action of actions) {
    switch (action.kind) {
      case 'hold':
        machine.admission.setHeld({ someAvg10: action.someAvg10 });
        machine.history.event({ atMs, kind: 'pressure', jobId: null, detail: { step: 'tight', someAvg10 } });
        break;
      case 'release-hold':
        machine.admission.setHeld(null);
        machine.history.event({ atMs, kind: 'pressure', jobId: null, detail: { step: 'normal', someAvg10 } });
        break;
      case 'freeze':
        if (await attempt(machine, 'freeze', action.jobId, atMs))
          machine.history.event({ atMs, kind: 'frozen', jobId: action.jobId, detail: { someAvg10 } });
        break;
      case 'thaw':
        if (await attempt(machine, 'thaw', action.jobId, atMs))
          machine.history.event({ atMs, kind: 'thawed', jobId: action.jobId, detail: {} });
        break;
      case 'stop':
        if (await attempt(machine, 'stop', action.jobId, atMs)) {
          machine.history.event({ atMs, kind: 'stopped', jobId: action.jobId, detail: { by: 'ladder', someAvg10 } });
          effects.ended(action.jobId, { kind: 'pressure-stopped', someAvg10: someAvg10 ?? 0 });
        }
        break;
    }
  }
}

/** A person (or an agent through the API) stops a running job from the board. */
export async function stopByPerson(
  machine: MachineState,
  jobId: string,
  by: 'person' | 'agent',
  effects: ControlEffects,
): Promise<boolean> {
  if (!(await attempt(machine, 'stop', jobId, effects.nowMs))) return false;
  machine.history.event({ atMs: effects.nowMs, kind: 'stopped', jobId, detail: { by } });
  effects.ended(jobId, { kind: 'stopped-by', by });
  return true;
}

/** A3.27: a job that only served its owner, whose owner died and whose grace ran out, is stopped. */
export async function stopOrphan(
  machine: MachineState,
  jobId: string,
  graceSeconds: number,
  effects: ControlEffects,
): Promise<boolean> {
  if (!(await attempt(machine, 'stop', jobId, effects.nowMs))) return false;
  machine.history.event({ atMs: effects.nowMs, kind: 'stopped', jobId, detail: { by: 'orphan' } });
  effects.ended(jobId, { kind: 'orphan-stopped', graceSeconds });
  return true;
}
