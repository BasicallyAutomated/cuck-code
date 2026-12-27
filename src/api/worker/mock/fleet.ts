/**
 * Machines's mock fragment: serves the variants in src/mocks/fleet.mock.ts (it holds no data itself).
 * Every control keeps its result, so the board reads the change: a reservation, a schedule, a pause, a stopped job.
 * Turning the hub host's reservation off is refused, as the server refuses it. Acting as the member, who is not an
 * admin (`?mock=getSession:member`, accounts phase 5), the board is refused (403), as the engine refuses it.
 */
import type {
  ApiErrorBody,
  FleetData,
  FleetMachine,
  FleetMachineNote,
  FleetPolicyData,
  fleetApi,
} from '../../contract/index.ts';
import { createFleetMocks, FLEET_ADMINS_ONLY } from '../../../mocks/fleet.mock.ts';
import { MOCK_NOTE_AUTHOR, mockNoteId, NO_SUCH_MACHINE_NOTE } from '../../../mocks/fleet-ops.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const TAG = /^[a-z0-9][a-z0-9-]{0,29}$/;

export const createFleetMock: MockFeature<typeof fleetApi> = (mock) => {
  const changed = new Map<string, FleetMachine>();
  /** The policy after the panel's changes (each keeps its result, so the panel reads it back). */
  let policy: FleetPolicyData | null = null;
  const withChanges = (data: FleetData): FleetData => ({
    ...data,
    machines: data.machines.map((machine) => changed.get(machine.id) ?? machine),
  });
  const update = (
    machineId: string,
    error: ApiErrorBody,
    change: (machine: FleetMachine) => FleetMachine,
  ): FleetMachine => {
    const current =
      changed.get(machineId) ?? mock.data.endpoints.getFleet.populated.machines.find((m) => m.id === machineId);
    if (current === undefined) throw new ApiFailure(error);
    const next = change(current);
    changed.set(next.id, next);
    return next;
  };
  const machineOf = (machineId: string): FleetMachine => {
    const current =
      changed.get(machineId) ?? mock.data.endpoints.getFleet.populated.machines.find((m) => m.id === machineId);
    if (current === undefined) throw new ApiFailure(NO_SUCH_MACHINE_NOTE.error);
    return current;
  };
  const noteOf = (machineId: string, noteId: string): FleetMachineNote => {
    const note = machineOf(machineId).notes?.find((entry) => entry.id === noteId);
    if (note === undefined) throw new ApiFailure(NO_SUCH_MACHINE_NOTE.error);
    return note;
  };
  return {
    getFleet: (_params, ctx) => {
      const variants = mock.data.endpoints.getFleet;
      const member = mock.scenario.names('getSession', 'member');
      return mock.query('getFleet', undefined, null, ctx, variants, (mode) => {
        if (member) throw new ApiFailure(FLEET_ADMINS_ONLY.error);
        return withChanges(mode === 'empty' ? variants.empty : variants.populated);
      });
    },
    setFleetReservation: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.setFleetReservation;
      return mock.mutation('setFleetReservation', null, ctx, variants, () => {
        const current =
          changed.get(path.machineId) ??
          mock.data.endpoints.getFleet.populated.machines.find((m) => m.id === path.machineId);
        if (current === undefined) throw new ApiFailure(variants.error.error);
        if (current.isHub && body.reservation === null) throw new ApiFailure(variants.error.error);
        const next: FleetMachine = { ...current, reservation: body.reservation, baseReservation: body.reservation };
        changed.set(next.id, next);
        return next;
      });
    },
    setFleetSchedule: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.setFleetSchedule;
      return mock.mutation('setFleetSchedule', null, ctx, variants, () =>
        update(path.machineId, variants.error.error, (m) => ({
          ...m,
          schedule: body.schedule,
          activeWindowId: null,
          reservation: m.baseReservation,
        })),
      );
    },
    setFleetPaused: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.setFleetPaused;
      return mock.mutation('setFleetPaused', null, ctx, variants, () =>
        update(path.machineId, variants.error.error, (m) => ({ ...m, paused: body.paused })),
      );
    },
    stopFleetJob: ({ path }, ctx) => {
      const variants = mock.data.endpoints.stopFleetJob;
      return mock.mutation('stopFleetJob', null, ctx, variants, () =>
        update(path.machineId, variants.error.error, (m) => {
          const job = m.jobs.find((j) => j.id === path.jobId);
          if (job === undefined) throw new ApiFailure(variants.error.error);
          return {
            ...m,
            jobs: m.jobs.filter((j) => j.id !== path.jobId),
            recent: [
              { id: job.id, label: job.label, end: { kind: 'stopped-by', by: 'person' }, at: new Date().toISOString() },
              ...m.recent,
            ],
          };
        }),
      );
    },
    getFleetPolicy: (_params, ctx) => {
      const variants = mock.data.endpoints.getFleetPolicy;
      return mock.query('getFleetPolicy', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' ? variants.empty : (policy ?? variants.populated),
      );
    },
    previewFleetPolicy: ({ body }, ctx) => {
      const variants = mock.data.endpoints.previewFleetPolicy;
      // Nothing is applied: the answer is the canned list, and an invalid tag is the server's own refusal.
      return mock.mutation('previewFleetPolicy', null, ctx, variants, () => {
        if (body.tags?.some((tag) => !TAG.test(tag)) === true) throw new ApiFailure(variants.error.error);
        return variants.success;
      });
    },
    setFleetPolicy: ({ body }, ctx) => {
      const variants = mock.data.endpoints.setFleetPolicy;
      return mock.mutation('setFleetPolicy', null, ctx, variants, () => {
        if (body.tags?.some((tag) => !TAG.test(tag)) === true) throw new ApiFailure(variants.error.error);
        const base = policy ?? variants.success;
        policy = {
          ...base,
          rules: body.rules ?? base.rules,
          machines: base.machines.map((machine) =>
            machine.id === body.machineId
              ? {
                  ...machine,
                  tags: body.tags ?? machine.tags,
                  idleOnly: body.idleOnly ?? machine.idleOnly,
                  minIdleSeconds: body.minIdleSeconds ?? machine.minIdleSeconds,
                }
              : machine,
          ),
        };
        return policy;
      });
    },
    addFleetNote: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.addFleetNote;
      return mock.mutation('addFleetNote', null, ctx, variants, () => {
        machineOf(path.machineId);
        if (body.body.trim() === '') throw new ApiFailure(variants.error.error);
        const now = new Date().toISOString();
        const me = MOCK_NOTE_AUTHOR;
        const note: FleetMachineNote = {
          id: mockNoteId(Date.now()),
          machineId: path.machineId,
          body: body.body.trim(),
          author: me,
          createdAt: now,
          revision: 1,
          updatedAt: now,
          updatedBy: me,
        };
        update(path.machineId, variants.error.error, (m) => ({ ...m, notes: [...(m.notes ?? []), note] }));
        return note;
      });
    },
    editFleetNote: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.editFleetNote;
      return mock.mutation('editFleetNote', null, ctx, variants, () => {
        const note = noteOf(path.machineId, path.noteId);
        if (note.revision !== body.revision) throw new ApiFailure(variants.error.error);
        const edited: FleetMachineNote = {
          ...note,
          body: body.body.trim(),
          revision: note.revision + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: MOCK_NOTE_AUTHOR,
        };
        update(path.machineId, variants.error.error, (m) => ({
          ...m,
          notes: (m.notes ?? []).map((entry) => (entry.id === edited.id ? edited : entry)),
        }));
        return edited;
      });
    },
    removeFleetNote: ({ path }, ctx) => {
      const variants = mock.data.endpoints.removeFleetNote;
      return mock.mutation('removeFleetNote', null, ctx, variants, () =>
        update(path.machineId, variants.error.error, (m) => ({
          ...m,
          notes: (m.notes ?? []).filter((note) => note.id !== path.noteId),
        })),
      );
    },
    getFleetNoteHistory: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getFleetNoteHistory;
      return mock.query('getFleetNoteHistory', path.noteId, null, ctx, variants, (mode) => {
        noteOf(path.machineId, path.noteId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    setFleetSlots: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.setFleetSlots;
      return mock.mutation('setFleetSlots', null, ctx, variants, () =>
        update(path.machineId, variants.error.error, (m) => {
          const maxJobs = m.baseReservation?.maxJobs ?? 0;
          if (body.slots !== null && body.slots.kept + body.slots.interactive >= maxJobs)
            throw new ApiFailure(variants.error.error);
          return {
            ...m,
            slots: body.slots === null ? { kept: 0, interactive: 0, set: false } : { ...body.slots, set: true },
          };
        }),
      );
    },
    // @gen:handlers
  };
};

/** Machines's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const fleetMockFragment: MockFragment<typeof fleetApi> = {
  data: createFleetMocks,
  handlers: createFleetMock,
};
