/**
 * Stub data for the fleet board: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar picks a
 * variant). The populated board is the hub host as atlas would show it (a reservation of 16 GiB, two sandboxes
 * running, two waiting, the two ways a job ended on its own) and a worker, vega, with a night schedule, a GPU, weak
 * enforcement, a job frozen by the pressure ladder, its 24-hour history and events, plus one job waiting for any
 * machine.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { FleetData, FleetMachine, FleetSparkPoint } from '../api/contract/index.ts';
import { createFleetPolicyMocks } from './fleet-policy.mock.ts';
import { ALARMS, CI01_NOTES, createFleetOpsMocks, INVERSIONS, ORPHANS } from './fleet-ops.mock.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** 288 five-minute peaks over 24 hours: a day of work and a quiet night, reproducible (no randomness). */
function history(baseGiB: number, reservedGiB: number): readonly FleetSparkPoint[] {
  return Array.from({ length: 288 }, (_, index) => {
    const minutesAgo = (287 - index) * 5;
    const wave = (Math.sin(index / 18) + 1) / 2;
    return {
      at: at(minutesAgo),
      appBytes: Math.round((baseGiB * wave + 1) * GIB),
      otherBytes: Math.round((20 + 10 * Math.cos(index / 30)) * GIB),
      reservedBytes: reservedGiB * GIB,
      someAvg10: index > 240 && index < 250 ? 26 : 1,
    };
  });
}

export const HUB_MACHINE: FleetMachine = {
  id: 'hub',
  label: 'This machine',
  isHub: true,
  online: true,
  engine: {
    engine: 'docker',
    version: '29.9.3',
    mode: 'rootful',
    runtime: 'runc',
    cpuCap: true,
    notes: ['Standard runtime (no gVisor): the container boundary is the kernel’s.'],
  },
  cores: 64,
  memory: { totalBytes: 128 * GIB, appBytes: 9 * GIB, otherBytes: 61 * GIB, freeBytes: 58 * GIB },
  pressure: { someAvg10: 1.2, fullAvg10: 0.3 },
  reservation: { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 },
  baseReservation: { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 },
  schedule: null,
  activeWindowId: null,
  pressureStep: 'normal',
  enforcement: { memory: 'hard', cpu: 'hard', pids: 'hard', gpu: 'none' },
  gpus: [],
  history: history(8, 16),
  events: [
    { at: at(3), kind: 'waited', jobId: 'job-e2e', detail: { reason: 'memory' } },
    { at: at(9), kind: 'admitted', jobId: 'job-docs-build', detail: {} },
    { at: at(25), kind: 'killed', jobId: 'job-fixture-gen', detail: { reason: 'thrash' } },
  ],
  reserved: { memoryBytes: 12 * GIB, cores: 6, jobs: 2 },
  paused: false,
  jobs: [
    {
      id: 'job-api-tests',
      label: 'Sandbox · api-server',
      projectId: 'project-api',
      sessionId: 'session-api-tests',
      containment: 'sandbox',
      frozen: false,
      priority: 'interactive',
      request: { memoryBytes: 8 * GIB, cores: 4 },
      admittedAt: at(42),
      memoryBytes: Math.round(6.4 * GIB),
    },
    {
      id: 'job-docs-build',
      label: 'Sandbox · docs-site',
      projectId: 'project-docs',
      sessionId: null,
      containment: 'sandbox',
      frozen: false,
      priority: 'unattended',
      request: { memoryBytes: 4 * GIB, cores: 2 },
      admittedAt: at(9),
      memoryBytes: Math.round(2.6 * GIB),
    },
  ],
  queue: [
    {
      id: 'job-e2e',
      label: 'Sandbox · web-app',
      priority: 'interactive',
      request: { memoryBytes: 8 * GIB, cores: 4 },
      position: 1,
      ahead: 0,
      reason: { kind: 'memory', reservedBytes: 12 * GIB, reservationBytes: 16 * GIB },
      since: at(3),
    },
    {
      id: 'job-index',
      label: 'Sandbox · search-index',
      priority: 'background',
      request: { memoryBytes: 2 * GIB, cores: 1 },
      position: 2,
      ahead: 1,
      reason: { kind: 'memory', reservedBytes: 12 * GIB, reservationBytes: 16 * GIB },
      since: at(1),
    },
  ],
  recent: [
    {
      id: 'job-fixture-gen',
      label: 'Sandbox · fixtures',
      end: { kind: 'thrash-killed', capBytes: 128 * MIB, stalledPercent: 16, windowSeconds: 20 },
      at: at(25),
    },
    { id: 'job-old-branch', label: 'Sandbox · legacy-ui', end: { kind: 'idle-stopped', idleSeconds: 900 }, at: at(70) },
  ],
};

export const WORKER_MACHINE: FleetMachine = {
  ...HUB_MACHINE,
  id: 'vega',
  label: 'vega',
  isHub: false,
  engine: null,
  cores: 24,
  memory: { totalBytes: 64 * GIB, appBytes: 10 * GIB, otherBytes: 30 * GIB, freeBytes: 24 * GIB },
  pressure: { someAvg10: 27.5, fullAvg10: 4.1 },
  reservation: { memoryBytes: 48 * GIB, cores: 16, maxJobs: 3 },
  baseReservation: { memoryBytes: 16 * GIB, cores: 6, maxJobs: 2 },
  schedule: {
    timeZone: 'America/Chicago',
    windows: [
      {
        id: 'night',
        days: [1, 2, 3, 4, 5, 6, 7],
        startMinute: 22 * 60,
        endMinute: 6 * 60,
        reservation: { memoryBytes: 48 * GIB, cores: 16, maxJobs: 3 },
      },
    ],
  },
  activeWindowId: 'night',
  pressureStep: 'shedding',
  enforcement: { memory: 'weak', cpu: 'none', pids: 'weak', gpu: 'weak' },
  gpus: [{ index: 0, name: 'NVIDIA GeForce RTX 3080', totalBytes: 10 * GIB, usedBytes: Math.round(3.2 * GIB) }],
  history: history(14, 48),
  events: [
    { at: at(2), kind: 'frozen', jobId: 'job-nightly', detail: { someAvg10: 27.5 } },
    { at: at(3), kind: 'pressure', jobId: null, detail: { step: 'tight', someAvg10: 27.5 } },
    { at: at(400), kind: 'schedule', jobId: null, detail: { window: 'night' } },
  ],
  reserved: { memoryBytes: 10 * GIB, cores: 4, jobs: 1 },
  paused: false,
  jobs: [
    {
      id: 'job-nightly',
      label: 'Tests · nightly suite',
      projectId: 'project-api',
      sessionId: null,
      containment: 'direct',
      frozen: true,
      priority: 'background',
      request: { memoryBytes: 10 * GIB, cores: 4 },
      admittedAt: at(31),
      memoryBytes: Math.round(7.9 * GIB),
    },
  ],
  queue: [],
  recent: [],
};

export function generateFleet(): FleetData {
  return {
    machines: [
      {
        ...HUB_MACHINE,
        slots: { kept: 1, interactive: 1, set: false },
        features: ['docker', 'git-history'],
        notes: [],
      },
      { ...WORKER_MACHINE, slots: { kept: 0, interactive: 0, set: false }, features: ['docker'], notes: CI01_NOTES },
    ],
    queue: [
      {
        id: 'job-gpu-render',
        label: 'Job · thumbnails (GPU)',
        priority: 'unattended',
        request: { memoryBytes: 6 * GIB, cores: 2 },
        gpu: true,
        position: 1,
        machineId: 'vega',
        reason: { kind: 'pressure', someAvg10: 27.5 },
        since: at(4),
      },
    ],
    historySince: at(24 * 60),
    generatedAt: at(0),
    alarms: ALARMS,
    inversions: INVERSIONS,
    orphans: ORPHANS,
  };
}

/** The engine's refusal of the board to anyone but this app's admins (accounts phase 5, server/features/fleet). */
export const FLEET_ADMINS_ONLY = apiError(
  'forbidden',
  'The fleet board is for this app’s admins; your machines are in Machines.',
  'mock-req-fleet-admins',
  false,
);

export function createFleetMocks() {
  return {
    getFleet: {
      populated: generateFleet(),
      // No machines: the server is starting (the hub host's card appears once it is ready).
      empty: { machines: [], queue: [], historySince: at(0), generatedAt: at(0) },
      error: apiError('unavailable', 'Machines is temporarily unavailable.', 'mock-req-get-fleet', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<FleetData>,
    setFleetReservation: {
      success: HUB_MACHINE,
      error: apiError('validation', 'The hub host always has a reservation.', 'mock-req-set-fleet-reservation', false),
    } satisfies MockMutationVariants<FleetMachine>,
    setFleetSchedule: {
      success: WORKER_MACHINE,
      error: apiError('validation', 'Unknown time zone.', 'mock-req-set-fleet-schedule', false),
    } satisfies MockMutationVariants<FleetMachine>,
    setFleetPaused: {
      success: HUB_MACHINE,
      error: apiError('not_found', 'No such machine.', 'mock-req-set-fleet-paused', false),
    } satisfies MockMutationVariants<FleetMachine>,
    stopFleetJob: {
      success: HUB_MACHINE,
      error: apiError('conflict', 'That job cannot be stopped from here.', 'mock-req-stop-fleet-job', false),
    } satisfies MockMutationVariants<FleetMachine>,
    ...createFleetPolicyMocks(),
    ...createFleetOpsMocks(HUB_MACHINE, WORKER_MACHINE),
    // @gen:mock-variants
  };
}
