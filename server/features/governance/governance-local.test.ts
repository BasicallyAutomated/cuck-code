/**
 * Governance in LOCAL mode (L.7; A4b.1, A4b.4 per app or project, under Settings), on SQLite with the local app's
 * modules and its one person (who manages the app):
 *
 *  - the AI policy round-trips its vendor and model lists as lists (JSON on SQLite: ./migrations/0003, text[] on
 *    The old hosted database) and its ceiling as a number; this month's spend is read from the ledger;
 *  - the app's blocks and a project's blocks are replaced whole, and a project reads both;
 *  - a trail row (the `run` surface, 0002's check on the old hosted database) is listed on the project's data trail, newest first;
 *  - the gates see the tables (`governancePresent` asks SQLite's catalog) and a blocked vendor's model is refused.
 *
 * The rules across people and organisations are the old hosted database suites (./verify-egress-*.test.ts).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiPolicyView, CodeProjectDataTrail, GovernanceBlockList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { modelRefusalFor } from './model-gate.ts';
import { governancePresent, recordTrail } from './store.ts';

const TOKEN = 'local-governance-token-0123456789abcdef0123';

describe('governance (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-governance-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Gov', source: { kind: 'empty' } }))
      .id;
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('the AI policy keeps its lists as lists and its ceiling as a number', async () => {
    const open = await call<AiPolicyView>('GET', '/v1/governance/ai-policy');
    expect(open).toMatchObject({ stored: false, canChange: true, monthSpendUsd: 0 });
    const saved = await call<AiPolicyView>('PUT', '/v1/governance/ai-policy', {
      allowedVendors: ['anthropic', 'openai'],
      allowedModels: ['anthropic/claude-sonnet-5-5'],
      maxTier: 'strong',
      monthlyUsdCeiling: 25,
    });
    expect(saved.stored).toBe(true);
    const read = await call<AiPolicyView>('GET', '/v1/governance/ai-policy');
    expect(read.policy).toEqual({
      allowedVendors: ['anthropic', 'openai'],
      allowedModels: ['anthropic/claude-sonnet-5-5'],
      maxTier: 'strong',
      monthlyUsdCeiling: 25,
    });
    // Outside the policy: refused by the gate a session's routing reads (../sessions/ladder.ts).
    const refusal = await modelRefusalFor(t.handle.db, { orgId: LOCAL_ORG_ID, projectId });
    expect(refusal?.('openai/gpt-5-mini')).toEqual(expect.any(String));
    expect(refusal?.('anthropic/claude-sonnet-5-5')).toBeNull();
    await call('PUT', '/v1/governance/ai-policy', {
      allowedVendors: null,
      allowedModels: null,
      maxTier: null,
      monthlyUsdCeiling: null,
    });
  });

  it('the app’s blocks and a project’s are replaced whole; the project reads both', async () => {
    const app = await call<GovernanceBlockList>('PUT', '/v1/governance/blocks', {
      blocks: [{ kind: 'ai-vendor', value: 'fireworks' }],
    });
    expect(app.blocks.map((block) => [block.kind, block.value])).toEqual([['ai-vendor', 'fireworks']]);
    await call<CodeProjectDataTrail>('PUT', `/v1/code/projects/${projectId}/blocks`, {
      blocks: [
        { kind: 'domain', value: 'example.com' },
        { kind: 'web-search', value: '' },
      ],
    });
    const trail = await call<CodeProjectDataTrail>('GET', `/v1/code/projects/${projectId}/data-trail`);
    expect(trail.projectBlocks.map((block) => block.kind).sort()).toEqual(['domain', 'web-search']);
    expect(trail.orgBlocks.map((block) => block.value)).toEqual(['fireworks']);
    expect(trail.enforcement).toBe('local');
    const refusal = await modelRefusalFor(t.handle.db, { orgId: LOCAL_ORG_ID, projectId });
    expect(refusal?.('fireworks/glm-5p3')).toEqual(expect.any(String));
    const replaced = await call<GovernanceBlockList>('PUT', '/v1/governance/blocks', { blocks: [] });
    expect(replaced.blocks).toEqual([]);
  });

  it('the trail lists what left, newest first, the `run` surface included', async () => {
    expect(await governancePresent(t.handle.db)).toBe(true);
    const at = t.now();
    const written = await recordTrail(t.handle.db, [
      {
        orgId: LOCAL_ORG_ID,
        userId: LOCAL_USER_ID,
        projectId,
        surface: 'session',
        destinationKind: 'ai-vendor',
        destination: 'anthropic',
        outcome: 'sent',
        at: new Date(at.getTime() - 1000),
      },
      {
        orgId: LOCAL_ORG_ID,
        userId: LOCAL_USER_ID,
        projectId,
        surface: 'run',
        destinationKind: 'machine',
        destination: 'vega',
        outcome: 'sent',
        at,
      },
    ]);
    expect(written).toBe(2);
    const trail = await call<CodeProjectDataTrail>('GET', `/v1/code/projects/${projectId}/data-trail`);
    expect(trail.items.map((item) => item.destination)).toEqual(['vega', 'anthropic']);
  });
});
