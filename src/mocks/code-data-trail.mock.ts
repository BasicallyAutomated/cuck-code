/**
 * Mock data of "where this project's information went" (A4b.5; src/api/contract/data-trail.ts) and of the
 * organisation's AI policy and blocks (A4b.1, A4b.4). ALL of their mock data lives here.
 */
import type {
  AiPolicyView,
  CodeProjectDataTrail,
  DataTrailEntry,
  GovernanceBlock,
  GovernanceBlockInput,
  GovernanceBlockList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';

const at = (minutesAgo: number) => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

const entry = (
  n: number,
  minutesAgo: number,
  fields: Pick<DataTrailEntry, 'surface' | 'destinationKind' | 'destination' | 'outcome'> & Partial<DataTrailEntry>,
): DataTrailEntry => ({
  id: `trail-${String(n)}`,
  at: at(minutesAgo),
  sessionId: 'session-001',
  sessionTitle: 'Fix the login form',
  person: 'Ada Lovelace',
  detail: null,
  bytes: null,
  ...fields,
});

export const blockOf = (
  n: number,
  scope: GovernanceBlock['scope'],
  input: GovernanceBlockInput,
  minutesAgo = 600,
): GovernanceBlock => ({
  id: `block-${scope}-${String(n)}`,
  scope,
  setAt: at(minutesAgo),
  setBy: 'Ada Lovelace',
  ...input,
});

export const SAMPLE_PROJECT_BLOCKS: readonly GovernanceBlock[] = [
  blockOf(1, 'project', { kind: 'ai-vendor', value: 'fireworks' }),
  blockOf(2, 'project', { kind: 'domain', value: 'telemetry.example.com' }),
];
export const SAMPLE_ORG_BLOCKS: readonly GovernanceBlock[] = [blockOf(1, 'org', { kind: 'claude-code', value: '' })];

/** Newest first: a session's model calls, a blocked vendor, a web search, a page read, an install and a push. */
export const SAMPLE_DATA_TRAIL: CodeProjectDataTrail = {
  projectBlocks: SAMPLE_PROJECT_BLOCKS,
  orgBlocks: SAMPLE_ORG_BLOCKS,
  canChange: true,
  enforcement: 'sandbox',
  items: [
    entry(9, 1, {
      surface: 'session',
      destinationKind: 'ai-vendor',
      destination: 'anthropic',
      outcome: 'sent',
      detail: 'anthropic/claude-sonnet-5-5',
    }),
    entry(8, 1, {
      surface: 'session',
      destinationKind: 'ai-vendor',
      destination: 'fireworks',
      outcome: 'blocked',
      detail: 'fireworks is blocked for this project',
    }),
    entry(7, 3, {
      surface: 'subagent',
      destinationKind: 'ai-vendor',
      destination: 'anthropic',
      outcome: 'sent',
      detail: 'anthropic/claude-haiku-5-5',
    }),
    entry(6, 4, {
      surface: 'session',
      destinationKind: 'web-search',
      destination: 'search.example.org',
      outcome: 'sent',
    }),
    entry(5, 4, {
      surface: 'session',
      destinationKind: 'web-page',
      destination: 'developer.mozilla.org',
      outcome: 'sent',
      bytes: 48_200,
    }),
    entry(4, 6, {
      surface: 'sandbox',
      destinationKind: 'package-registry',
      destination: 'registry.npmjs.org',
      outcome: 'sent',
      sessionId: null,
      sessionTitle: null,
      person: null,
      bytes: 412_300,
    }),
    entry(3, 7, {
      surface: 'sandbox',
      destinationKind: 'sandbox-egress',
      destination: 'telemetry.example.com',
      outcome: 'blocked',
      sessionId: null,
      sessionTitle: null,
      person: null,
      detail: 'blocked',
    }),
    entry(2, 30, {
      surface: 'automation',
      destinationKind: 'ai-vendor',
      destination: 'anthropic',
      outcome: 'sent',
      sessionId: null,
      sessionTitle: null,
      detail: 'anthropic/claude-sonnet-5-5',
    }),
    entry(1, 90, {
      surface: 'git',
      destinationKind: 'git-remote',
      destination: 'git.example.com',
      outcome: 'sent',
      person: 'Grace Hopper',
      sessionTitle: null,
    }),
  ],
};

/** A new project: nothing has left yet, and no blocks. */
export const NO_DATA_TRAIL: CodeProjectDataTrail = {
  projectBlocks: [],
  orgBlocks: [],
  canChange: true,
  enforcement: 'sandbox',
  items: [],
};

export const SAMPLE_AI_POLICY: AiPolicyView = {
  policy: { allowedVendors: ['anthropic', 'openai'], allowedModels: null, maxTier: 'strong', monthlyUsdCeiling: 500 },
  stored: true,
  updatedAt: at(1_440),
  monthSpendUsd: 123.45,
  canChange: true,
};

export const OPEN_AI_POLICY: AiPolicyView = {
  policy: { allowedVendors: null, allowedModels: null, maxTier: null, monthlyUsdCeiling: null },
  stored: false,
  updatedAt: null,
  monthSpendUsd: 0,
  canChange: true,
};

export const SAMPLE_ORG_BLOCK_LIST: GovernanceBlockList = { blocks: SAMPLE_ORG_BLOCKS, canChange: true };
export const NO_ORG_BLOCKS: GovernanceBlockList = { blocks: [], canChange: true };
