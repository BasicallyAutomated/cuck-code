/**
 * A `propose_test_change` card across a session and its workers (backlog approval-card-pending-stall; ./test-changes.ts)
 * on a real local app (SQLite): a card the person approved in a session opens its files for that session, the sessions
 * above it and the workers under it (a worker never asked again for what its parent was granted, and the parent sees
 * its worker's card in `list_test_changes`); never for another session tree, and never a file the card does not name.
 * A card still waiting is read across the same sessions (the turn-end gate waits on it, ../test-guard/service.ts).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { ApprovalRequest } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { ownerOf } from '../sessions/service.ts';
import { pgSessionStore } from '../sessions/store.ts';
import { testChangeCards } from './test-changes.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('test change cards across a session tree (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-test-change-tree-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'T', source: { kind: 'empty' } })).id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('an approved card opens its files for the asking session, its parent and its workers, never another tree', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const store = pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID });
    const make = (title: string, parentId: string | null): Promise<AgentSession> =>
      store.createSession({ projectId, profile: 'code', mode: 'bypass', title, parentId, subagent: null });
    const parent = await make('lead', null);
    const worker = await make('worker', parent.id);
    const grandchild = await make('worker of worker', worker.id);
    const stranger = await make('another chat', null);
    const strangerWorker = await make('its worker', stranger.id);
    const cards = testChangeCards(services, principal);
    const signal = new AbortController().signal;
    const approve = async (id: string): Promise<void> => {
      const card = await call<ApprovalRequest>('GET', `/v1/approvals/${id}`);
      await call('POST', `/v1/approvals/${id}/decision`, { actionId: 'approve', argsHash: card.argsHash });
    };

    // The lead's card, approved by the person: its worker (and the worker's own worker) may edit that file.
    const lead = await cards.propose(
      parent,
      { paths: ['tests/totals.test.ts'], reason: 'it expects totals without tax; the request adds tax', change: 'x' },
      signal,
    );
    if (!lead.ok) throw new Error(lead.reason);
    await approve(lead.card.id);
    expect([...(await cards.approvedPaths(parent.id))]).toEqual(['tests/totals.test.ts']);
    expect([...(await cards.approvedPaths(worker.id))]).toEqual(['tests/totals.test.ts']);
    expect([...(await cards.approvedPaths(grandchild.id))]).toEqual(['tests/totals.test.ts']);
    // Never across trees.
    expect([...(await cards.approvedPaths(stranger.id))]).toEqual([]);
    expect([...(await cards.approvedPaths(strangerWorker.id))]).toEqual([]);

    // The worker's card: the lead sees it in its list, and once approved it opens the file for the lead too.
    const asked = await cards.propose(
      worker,
      { paths: ['tests/rounding.test.ts'], reason: 'it pins the old rounding, which the request changes', change: 'y' },
      signal,
    );
    if (!asked.ok) throw new Error(asked.reason);
    expect((await cards.list(parent, signal)).map((card) => card.id)).toContain(asked.card.id);
    expect((await cards.pendingCards(parent.id)).map((card) => card.id)).toEqual([asked.card.id]);
    expect((await cards.pendingCards(stranger.id)).map((card) => card.id)).toEqual([]);
    expect(await cards.approvedPaths(parent.id)).not.toContain('tests/rounding.test.ts');
    await approve(asked.card.id);
    expect(await cards.approvedPaths(parent.id)).toContain('tests/rounding.test.ts');
    expect(await cards.approvedPaths(grandchild.id)).toContain('tests/rounding.test.ts');
    expect(await cards.approvedPaths(stranger.id)).not.toContain('tests/rounding.test.ts');
    expect(await cards.pendingCards(parent.id)).toEqual([]);
    // Only what the cards name.
    expect(await cards.approvedPaths(worker.id)).not.toContain('tests/other.test.ts');
    expect((await cards.list(stranger, signal)).length).toBe(0);
  });
});
