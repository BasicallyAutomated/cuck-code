/**
 * Stub data for the fleet policy panels (tags, change rules, idle-only machines, capabilities; ledger A3.15-A3.17),
 * keyed by endpoint id like src/mocks/fleet.mock.ts. The populated policy is the same two machines as the board: the
 * hub host, and vega with a GPU, plus one office PC that only works while its person is away.
 */
import type { FleetPolicyData, FleetPolicyDryRun } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const GIB = 1024 ** 3;
const generatedAt = new Date(MOCK_EPOCH_MS).toISOString();

export const POLICY_DATA: FleetPolicyData = {
  machines: [
    {
      id: 'hub',
      label: 'This machine',
      online: true,
      tags: ['production'],
      idleOnly: false,
      minIdleSeconds: 300,
      away: null,
      asks: true,
      capabilities: { os: 'linux', osVersion: null, arch: 'x86_64', cores: 32, memoryBytes: 128 * GIB, gpus: [] },
    },
    {
      id: 'vega',
      label: 'vega',
      online: true,
      tags: ['lab'],
      idleOnly: false,
      minIdleSeconds: 300,
      away: null,
      asks: false,
      capabilities: {
        os: 'linux',
        osVersion: '24.04',
        arch: 'x86_64',
        cores: 16,
        memoryBytes: 64 * GIB,
        gpus: [{ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 3080', vramBytes: 10 * GIB }],
      },
    },
    {
      id: 'office-pc',
      label: 'Office PC',
      online: true,
      tags: [],
      idleOnly: true,
      minIdleSeconds: 600,
      away: false,
      asks: false,
      capabilities: {
        os: 'windows',
        osVersion: '10.0.26100',
        arch: 'x86_64',
        cores: 12,
        memoryBytes: 32 * GIB,
        gpus: [],
      },
    },
    {
      id: 'small-pi',
      label: 'Smallpi',
      online: true,
      tags: ['kiosk'],
      idleOnly: false,
      minIdleSeconds: 300,
      away: null,
      asks: false,
      capabilities: { os: 'linux', osVersion: null, arch: 'aarch64', cores: 4, memoryBytes: 8 * GIB, gpus: [] },
    },
  ],
  rules: [{ id: 'production-ask', tag: 'production', requires: 'ask', window: null }],
  knownTags: ['lab', 'production', 'kiosk'],
  generatedAt,
};

export const DRY_RUN: FleetPolicyDryRun = {
  applied: false,
  machineId: 'vega',
  problem: null,
  running: [{ jobId: 'job-nightly', label: 'Sandbox · nightly', machineId: 'vega', effects: ['keeps-running'] }],
  queued: [
    {
      jobId: 'job-train',
      label: 'GPU training',
      before: ['vega'],
      after: [],
      effect: 'waits',
      reason: { kind: 'needs', need: 'gpu', wanted: 'any' },
    },
  ],
};

export function createFleetPolicyMocks() {
  return {
    getFleetPolicy: {
      populated: POLICY_DATA,
      empty: { machines: [], rules: [], knownTags: ['lab', 'production', 'kiosk'], generatedAt },
      error: apiError('unavailable', 'The fleet policy is temporarily unavailable.', 'mock-req-get-fleet-policy', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<FleetPolicyData>,
    previewFleetPolicy: {
      success: DRY_RUN,
      error: apiError('validation', 'Tags are lower-case words.', 'mock-req-preview-fleet-policy', false),
    } satisfies MockMutationVariants<FleetPolicyDryRun>,
    setFleetPolicy: {
      success: POLICY_DATA,
      error: apiError('validation', 'Tags are lower-case words.', 'mock-req-set-fleet-policy', false),
    } satisfies MockMutationVariants<FleetPolicyData>,
  };
}
