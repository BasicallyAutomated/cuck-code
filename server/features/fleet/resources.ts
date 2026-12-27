/**
 * The fleet's resource picture for one caller (ledger A3.12 `get_fleet_resources`): every machine the caller may
 * see, with its reservation, use and queue, and only a COUNT of the rest. Who sees which machine:
 *   - a fleet admin sees every machine: every caller the app builds is one (the app's one person, its runs and lanes;
 *     the old hosted build's FLEET_ADMIN_EMAILS is archived, L.11);
 *   - any other caller sees only the machines they paired themselves (a worker's owner), and nothing else.
 * Hidden machines are never named. A question about one the caller may not see answers `withheld`, and so does a
 * question about one that does not exist, to a caller who is not an admin: existence is not leaked either.
 */
import type {
  FleetMachineResources,
  FleetNoteView,
  FleetResourcesAnswer,
  FleetWaitingJob,
} from '../../../packages/agent-runtime/src/tools/fleet/types.ts';
import { describeWait } from './admission.ts';
import type { FleetCore } from './core.ts';
import { enforcementOf, gpusOf, type MachineState } from './machine.ts';
import type { FleetNotes, MachineNote } from './notes.ts';

export interface FleetCaller {
  readonly userId: string;
  readonly fleetAdmin: boolean;
}

/** Whether `caller` may see `machine` at all. */
export function maySee(machine: MachineState, caller: FleetCaller): boolean {
  return caller.fleetAdmin || (machine.ownerId !== null && machine.ownerId === caller.userId);
}

const noteView = (note: MachineNote): FleetNoteView => ({
  id: note.id,
  body: note.body,
  by: note.updatedBy.name,
  aiWritten: note.updatedBy.ai,
  date: note.updatedAt.toISOString().slice(0, 10),
  revision: note.revision,
});

export function machineResources(machine: MachineState, notes: readonly MachineNote[] = []): FleetMachineResources {
  const snapshot = machine.admission.snapshot();
  const stats = machine.last;
  const frozen = machine.ladder.frozen();
  const appBytes = [...machine.measured.values()].reduce((sum, bytes) => sum + bytes, 0);
  return {
    machineId: machine.id,
    label: machine.label,
    isHub: machine.isHub,
    online: machine.online,
    reservation: snapshot.reservation,
    scheduleWindow: machine.windowId,
    reserved: snapshot.reserved,
    memory: stats === null ? null : { totalBytes: stats.totalBytes, freeBytes: stats.availableBytes, appBytes },
    pressure: { someAvg10: stats?.someAvg10 ?? null, step: machine.ladder.step },
    paused: snapshot.paused,
    enforcement: enforcementOf(machine),
    gpus: gpusOf(machine),
    running: snapshot.running.map((job) => ({
      id: job.id,
      label: job.label,
      projectId: job.projectId,
      sessionId: job.sessionId ?? null,
      priority: job.priority,
      containment: job.containment ?? 'sandbox',
      request: job.request,
      memoryBytes: machine.measured.get(job.id) ?? null,
      frozen: frozen.has(job.id),
      since: job.admittedAt.getTime(),
    })),
    queue: snapshot.queue.map((job): FleetWaitingJob => ({
      id: job.id,
      label: job.label,
      priority: job.priority,
      request: job.request,
      position: job.position,
      reason: describeWait(machine.label, job.reason, job.ahead),
    })),
    notes: notes.map(noteView),
  };
}

/** What the report reads from the fleet (the core, or a test's stand-in). */
export type FleetReader = Pick<FleetCore, 'machines' | 'placementQueue'> & {
  /** A3.25: the machines' notes (a stand-in without them reports none). */
  readonly notes?: Pick<FleetNotes, 'list'>;
};

export function fleetResources(
  fleet: FleetReader,
  caller: FleetCaller,
  machineId: string | null,
  nowMs: number,
): FleetResourcesAnswer {
  const all = fleet.machines();
  const visible = all.filter((machine) => maySee(machine, caller));
  if (machineId !== null) {
    const machine = all.find((candidate) => candidate.id === machineId);
    if (machine === undefined) {
      return caller.fleetAdmin
        ? { kind: 'gap', message: `There is no machine ${machineId} on the fleet.` }
        : { kind: 'withheld', message: 'You may not see that machine.' };
    }
    if (!maySee(machine, caller)) return { kind: 'withheld', message: 'You may not see that machine.' };
  }
  if (visible.length === 0 && all.length > 0) {
    return { kind: 'withheld', message: `There are ${String(all.length)} machines, and none of them is yours to see.` };
  }
  const shown = machineId === null ? visible : visible.filter((machine) => machine.id === machineId);
  const labels = new Map(all.map((machine) => [machine.id, machine.label]));
  const visibleIds = new Set(visible.map((machine) => machine.id));
  const waiting = fleet
    .placementQueue()
    .filter((entry) => caller.fleetAdmin || (entry.machineId !== null && visibleIds.has(entry.machineId)))
    .map((entry) => ({
      id: entry.job.id,
      label: entry.job.label,
      priority: entry.job.priority,
      request: entry.job.request,
      position: entry.position,
      reason: describeWait(labels.get(entry.machineId ?? '') ?? 'the fleet', entry.reason),
      closestMachineId: entry.machineId,
    }));
  return {
    kind: 'ok',
    view: {
      machines: shown.map((machine) => machineResources(machine, fleet.notes?.list(machine.id) ?? [])),
      withheldMachines: all.length - visible.length,
      waitingForAnyMachine: waiting,
      sampledAt: nowMs,
    },
  };
}
