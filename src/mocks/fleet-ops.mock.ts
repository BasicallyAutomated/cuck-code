/**
 * Stub data for the fleet board's operations view (ledger A3.25–A3.28), keyed by endpoint id like ./fleet.mock.ts: a
 * person's note and an agent's (AI-written, edited once) on vega, a job waiting while vega sits idle because it is
 * pinned to the hub host for no stated reason, an urgent fix waiting behind a background test, and a dev server whose
 * owner went away. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type {
  FleetIdleAlarm,
  FleetInversion,
  FleetMachine,
  FleetMachineNote,
  FleetNoteHistory,
  FleetOrphan,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;

/** Who writes a note the person adds or edits in the mock (the worker fragment holds no data of its own). */
export const MOCK_NOTE_AUTHOR: FleetMachineNote['author'] = { id: 'mock-user', name: 'you', ai: false };
/** A machine or note the mock does not hold (check:backend's unknown ids). */
export const NO_SUCH_MACHINE_NOTE = apiError('not_found', 'No such machine or note.', 'mock-req-fleet-note', false);
/** A new note's id in the mock. */
export const mockNoteId = (now: number): string => `note-${String(now)}`;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const CI01_NOTES: readonly FleetMachineNote[] = [
  {
    id: 'note-vm-cpu',
    machineId: 'vega',
    body: 'Limited by CPU, not memory: two jobs bring the load to about 70.',
    author: { id: 'user-ana', name: 'ana@example.com', ai: false },
    createdAt: at(3 * 24 * 60),
    revision: 1,
    updatedAt: at(3 * 24 * 60),
    updatedBy: { id: 'user-ana', name: 'ana@example.com', ai: false },
  },
  {
    id: 'note-vm-docker',
    machineId: 'vega',
    body: 'Has Docker and Firefox; the WSL rig has neither, so browser jobs that need them stay here.',
    author: { id: 'user-ana', name: 'agent · nightly suite', ai: true },
    createdAt: at(2 * 24 * 60),
    revision: 2,
    updatedAt: at(60),
    updatedBy: { id: 'user-ana', name: 'agent · nightly suite', ai: true },
  },
];

export const NOTE_HISTORY: FleetNoteHistory = {
  note: CI01_NOTES[1] as FleetMachineNote,
  revisions: [
    {
      revision: 2,
      body: 'Has Docker and Firefox; the WSL rig has neither, so browser jobs that need them stay here.',
      editedBy: { id: 'user-ana', name: 'agent · nightly suite', ai: true },
      editedAt: at(60),
    },
    {
      revision: 1,
      body: 'Has Docker.',
      editedBy: { id: 'user-ana', name: 'agent · nightly suite', ai: true },
      editedAt: at(2 * 24 * 60),
    },
  ],
};

export const ALARMS: readonly FleetIdleAlarm[] = [
  {
    jobId: 'job-lint',
    label: 'Check · lint and format',
    priority: 'background',
    sessionId: 'session-lint',
    since: at(6),
    waitingOn: 'hub',
    reason: { kind: 'jobs', running: 2, maxJobs: 2 },
    idle: [{ machineId: 'vega', label: 'vega', blockers: [{ kind: 'pinned', to: 'hub', stated: null }] }],
    spillsAt: at(3),
  },
];

export const INVERSIONS: readonly FleetInversion[] = [
  {
    machineId: 'hub',
    waiting: { id: 'job-gate-fix', label: 'Fix · the test gate', priority: 'unblocking' },
    holder: { id: 'sbx-tests', label: 'Tests · nightly e2e', priority: 'background' },
    since: at(2),
  },
];

export const ORPHANS: readonly FleetOrphan[] = [
  {
    jobId: 'job-dev-server',
    machineId: 'hub',
    label: 'Dev server · web',
    serves: 'owner',
    orphanedAt: at(9),
    outcome: 'stopped',
    outcomeAt: at(8),
    graceEndsAt: at(8),
    logRef: null,
  },
  {
    jobId: 'job-build',
    machineId: 'vega',
    label: 'Build · release bundle',
    serves: 'result',
    orphanedAt: at(12),
    outcome: 'finished',
    outcomeAt: at(4),
    graceEndsAt: null,
    logRef: 'logs/job-build.log',
  },
];

export function createFleetOpsMocks(hub: FleetMachine, worker: FleetMachine) {
  return {
    addFleetNote: {
      success: CI01_NOTES[0] as FleetMachineNote,
      error: apiError('validation', 'A note needs some text.', 'mock-req-add-fleet-note', false),
    } satisfies MockMutationVariants<FleetMachineNote>,
    editFleetNote: {
      success: CI01_NOTES[1] as FleetMachineNote,
      error: apiError('conflict', 'Someone edited that note since you read it.', 'mock-req-edit-fleet-note', false),
    } satisfies MockMutationVariants<FleetMachineNote>,
    removeFleetNote: {
      success: worker,
      error: apiError('not_found', 'No such note on that machine.', 'mock-req-remove-fleet-note', false),
    } satisfies MockMutationVariants<FleetMachine>,
    getFleetNoteHistory: {
      populated: NOTE_HISTORY,
      empty: { note: CI01_NOTES[0] as FleetMachineNote, revisions: [] },
      error: apiError('not_found', 'No such note on that machine.', 'mock-req-fleet-note-history', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<FleetNoteHistory>,
    setFleetSlots: {
      success: hub,
      error: apiError('validation', 'At least one of the slots must stay open to every job.', 'mock-req-slots', false),
    } satisfies MockMutationVariants<FleetMachine>,
  };
}
