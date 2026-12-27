/**
 * The fleet service (DESIGN.md § Resource reservations and the live fleet board): the core (./core.ts — machines,
 * admission, the scheduler, the clock) plus what the board's controls change and the board itself (GET /v1/fleet):
 * a machine's base reservation, its schedule (./schedule.ts), pausing admissions, stopping a job.
 */
import type {
  FleetData,
  FleetIdleAlarm,
  FleetMachine,
  FleetMachineNote,
  FleetNoteHistory,
  FleetOrphan,
  FleetPolicyChangeRequest,
  FleetPolicyData,
  FleetPolicyDryRun,
} from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import type { Reservation } from './admission.ts';
import { stopByPerson } from './controls.ts';
import { FleetCore } from './core.ts';
import { WATCH_TTL_MS } from './history.ts';
import { changeOf, policyData } from './policy-board.ts';
import { saveReservation } from './repo.ts';
import type { ReservationSchedule } from './schedule.ts';
import { saveSchedule } from './schedules-repo.ts';
import type { IdleAlarm } from './alarms.ts';
import type { MachineState } from './machine.ts';
import type { MachineNote, NoteAuthor } from './notes.ts';
import type { OrphanRecord } from './orphans.ts';
import { slotProblem, type SlotPolicy } from './slots.ts';
import { saveSlots } from './slots-repo.ts';

export { FleetCore, HUB_MACHINE_ID } from './core.ts';
export type { FleetServiceOptions } from './machine.ts';
export type { JobControl, StatsSource } from './machine.ts';

export class FleetService extends FleetCore {
  async setReservation(machineId: string, reservation: Reservation | null, by: string): Promise<FleetMachine> {
    const machine = this.machineOr404(machineId);
    if (machine.isHub && reservation === null) {
      throw new HttpError('validation', 'The hub host always has a reservation: it shares its memory with the server.');
    }
    if (reservation === null && machine.schedule !== null) {
      throw new HttpError('validation', 'Remove the machine’s schedule before turning its reservation off.');
    }
    const row = await saveReservation(this.db, machineId, reservation, by);
    if (row === null) throw new HttpError('not_found', 'No such machine.');
    machine.base = row.reservation;
    this.event(machine, 'reservation', null, { memoryBytes: row.reservation?.memoryBytes ?? null });
    this.applySchedules(true);
    return this.card(machine);
  }

  async setSchedule(machineId: string, schedule: ReservationSchedule | null, by: string): Promise<FleetMachine> {
    const machine = this.machineOr404(machineId);
    const next = schedule === null || schedule.windows.length === 0 ? null : schedule;
    if (next !== null && machine.base === null) {
      throw new HttpError('validation', 'Turn the machine’s reservation on before giving it a schedule.');
    }
    await saveSchedule(this.db, machineId, next, by);
    machine.schedule = next;
    this.applySchedules(true);
    return this.card(machine);
  }

  setPaused(machineId: string, paused: boolean): FleetMachine {
    const machine = this.machineOr404(machineId);
    machine.admission.setPaused(paused);
    this.event(machine, paused ? 'paused' : 'resumed', null, {});
    if (!paused) this.scheduler.pump();
    return this.card(machine);
  }

  async stopJob(machineId: string, jobId: string, by: 'person' | 'agent'): Promise<FleetMachine> {
    const machine = this.machineOr404(machineId);
    const job = machine.admission.snapshot().running.find((running) => running.id === jobId);
    if (job === undefined) throw new HttpError('not_found', 'That job is not running there.');
    const stopped = await stopByPerson(machine, jobId, by, {
      nowMs: this.now().getTime(),
      ended: (id, end) => {
        this.ended(machineId, id, job.label, end);
      },
    });
    if (!stopped) throw new HttpError('conflict', 'That job cannot be stopped from here.');
    return this.card(machine);
  }

  /** The policy panels' read (A3.15-A3.17): tags, idle settings, what each worker reported, the change rules. */
  policyBoard(): FleetPolicyData {
    return policyData(this.machines(), this.policy, this.now());
  }

  /** The dry run: what the change would move, applying nothing. */
  previewPolicy(request: FleetPolicyChangeRequest): FleetPolicyDryRun {
    return { ...this.policy.preview(changeOf(request, this.machines(), this.policy), this.policyView()) };
  }

  async setPolicy(request: FleetPolicyChangeRequest, by: string): Promise<FleetPolicyData> {
    await this.policy.apply(changeOf(request, this.machines(), this.policy), by);
    return this.policyBoard();
  }

  /** A3.28: the slots a machine holds back (null: the defaults, which follow its reservation). */
  async setSlots(machineId: string, slots: SlotPolicy | null, by: string): Promise<FleetMachine> {
    const machine = this.machineOr404(machineId);
    if (slots !== null) {
      const maxJobs = machine.base?.maxJobs ?? machine.admission.snapshot().reservation?.maxJobs ?? null;
      if (maxJobs === null)
        throw new HttpError('validation', 'Turn the machine’s reservation on before holding slots.');
      const problem = slotProblem(slots, maxJobs);
      if (problem !== null) throw new HttpError('validation', problem);
    }
    if (this.options.slotsDb !== undefined) await saveSlots(this.options.slotsDb, machineId, slots, by);
    machine.admission.setSlots(slots ?? 'default');
    this.event(machine, 'reservation', null, { kept: slots?.kept ?? null, interactive: slots?.interactive ?? null });
    this.scheduler.pump();
    return this.card(machine);
  }

  /** A3.25: a note on a machine; `author.ai` marks an agent's. */
  async addNote(machineId: string, body: string, author: NoteAuthor): Promise<FleetMachineNote> {
    this.machineOr404(machineId);
    return noteOut(await this.notes.add(machineId, body, author));
  }

  async editNote(
    machineId: string,
    noteId: string,
    body: string,
    by: NoteAuthor,
    revision?: number,
  ): Promise<FleetMachineNote> {
    this.machineOr404(machineId);
    return noteOut(await this.notes.edit(machineId, noteId, body, by, revision));
  }

  async removeNote(machineId: string, noteId: string): Promise<FleetMachine> {
    const machine = this.machineOr404(machineId);
    await this.notes.remove(machineId, noteId);
    return this.card(machine);
  }

  async noteHistory(machineId: string, noteId: string): Promise<FleetNoteHistory> {
    this.machineOr404(machineId);
    const note = this.notes.list(machineId).find((candidate) => candidate.id === noteId);
    if (note === undefined) throw new HttpError('not_found', 'No such note on that machine.');
    const revisions = await this.notes.history(machineId, noteId);
    return {
      note: noteOut(note),
      revisions: revisions.map((revision) => ({
        revision: revision.revision,
        body: revision.body,
        editedBy: revision.editedBy,
        editedAt: revision.editedAt.toISOString(),
      })),
    };
  }

  /** A3.27: a session re-attaches to a job whose owner died (it keeps running, or was finishing). */
  reattach(jobId: string, leaseId: string): OrphanRecord | null {
    return this.orphans.reattach(jobId, leaseId);
  }

  /** Work to run before each board is built (the sandboxes module refreshes its measured memory). */
  beforeBoard(work: () => Promise<void>): void {
    this.beforeBoardWork.push(work);
  }

  async board(): Promise<FleetData> {
    for (const work of this.beforeBoardWork) await work().catch(() => undefined);
    const nowMs = this.now().getTime();
    for (const machine of this.byId.values()) {
      // Someone is looking: sampled every 2 s for a while (and read now, so the card is current).
      machine.watchedUntilMs = nowMs + WATCH_TTL_MS;
      if (machine.stats !== null) await this.sample(machine).catch(() => undefined);
    }
    const machines = this.machines()
      .map((machine) => this.card(machine))
      .sort((a, b) => Number(b.isHub) - Number(a.isHub) || a.label.localeCompare(b.label));
    const queue = this.scheduler.queue().map((entry) => ({
      id: entry.job.id,
      label: entry.job.label,
      priority: entry.job.priority,
      request: entry.job.request,
      gpu: entry.job.gpu,
      position: entry.position,
      machineId: entry.machineId,
      reason: entry.reason,
      since: entry.since.toISOString(),
    }));
    return {
      machines,
      queue,
      historySince: this.startedAt.toISOString(),
      generatedAt: this.now().toISOString(),
      alarms: this.idleAlarms().map(alarmOut),
      inversions: this.inversions().map((inversion) => ({
        machineId: inversion.machineId,
        waiting: inversion.waiting,
        holder: inversion.holder,
        since: inversion.since.toISOString(),
      })),
      orphans: this.orphans.list().map(orphanOut),
    };
  }

  /** The card, with the machine's notes, declared features and slot holds (A3.25, A3.26, A3.28). */
  protected override card(machine: MachineState): FleetMachine {
    return {
      ...super.card(machine),
      notes: this.notes.list(machine.id).map(noteOut),
      features: this.policy.machinePolicy(machine.id).features ?? [],
      slots: { ...machine.admission.slots(), set: machine.admission.slotsSet() },
    };
  }
}

export function noteOut(note: MachineNote): FleetMachineNote {
  return {
    id: note.id,
    machineId: note.machineId,
    body: note.body,
    author: note.author,
    createdAt: note.createdAt.toISOString(),
    revision: note.revision,
    updatedAt: note.updatedAt.toISOString(),
    updatedBy: note.updatedBy,
  };
}

function alarmOut(alarm: IdleAlarm): FleetIdleAlarm {
  return {
    jobId: alarm.jobId,
    label: alarm.label,
    priority: alarm.priority,
    sessionId: alarm.sessionId,
    since: alarm.since.toISOString(),
    waitingOn: alarm.waitingOn,
    reason: alarm.reason,
    idle: alarm.idle,
    spillsAt: alarm.spillsAt?.toISOString() ?? null,
  };
}

function orphanOut(record: OrphanRecord): FleetOrphan {
  return {
    jobId: record.jobId,
    machineId: record.machineId,
    label: record.label,
    serves: record.serves,
    orphanedAt: record.orphanedAt.toISOString(),
    outcome: record.outcome,
    outcomeAt: record.outcomeAt.toISOString(),
    graceEndsAt: record.graceEndsAt?.toISOString() ?? null,
    logRef: record.logRef,
  };
}
