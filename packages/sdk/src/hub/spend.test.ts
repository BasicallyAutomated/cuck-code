import { describe, expect, it } from 'vitest';
import { HUB_SPEND_SCHEMA, HubSpendPayloadError, parseHubSpendPayload, type HubSpendPayload } from './spend.ts';

const valid: HubSpendPayload = {
  schema: HUB_SPEND_SCHEMA,
  version: 1,
  ledgerRowId: '5e6f0f43-0000-4000-8000-000000000001',
  vendor: 'anthropic',
  model: 'anthropic/claude-sonnet-5-5',
  inputTokens: 10,
  outputTokens: 2,
  cost: { usd: 0.01, basis: 'price-table' },
  feature: 'agent',
  projectId: 'p-1',
  sessionId: 's-1',
  taskId: null,
  subject: 'person-1',
  attribution: 'hub',
};

describe('parseHubSpendPayload', () => {
  it('reads a valid payload back unchanged, with and without the optional fields', () => {
    expect(parseHubSpendPayload(valid)).toEqual(valid);
    const withJob = { ...valid, launchSiteJobId: 'job-1', cost: { ...valid.cost, billed: false } };
    expect(parseHubSpendPayload(withJob)).toEqual(withJob);
  });

  it.each([
    ['a newer version', { ...valid, version: 2 }],
    ['another schema', { ...valid, schema: 'other' }],
    ['a subject without hub attribution', { ...valid, attribution: 'unattributed' }],
    ['hub attribution without a subject', { ...valid, subject: null }],
    ['an unknown cost basis', { ...valid, cost: { usd: 1, basis: 'guess' } }],
    ['a negative cost', { ...valid, cost: { usd: -1, basis: 'price-table' } }],
    ['fractional tokens', { ...valid, inputTokens: 1.5 }],
    ['no ledger row', { ...valid, ledgerRowId: '' }],
  ])('refuses %s', (_why, payload) => {
    expect(() => parseHubSpendPayload(payload)).toThrow(HubSpendPayloadError);
  });
});
