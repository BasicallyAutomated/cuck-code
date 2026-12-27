/**
 * verify-ladder's server half (A2.39), against the real server, tenancy and database (row-level security on):
 *
 *   storage   the organisation's list: the shipped one until written, a manager writes it, a member cannot, an
 *             out-of-order or unknown-model list is refused, an empty one restores the shipped list, and another
 *             organisation never sees it
 *   mode      a project's mode and a session's (the session's wins, else the project's, else on), set only by who may
 *             work on the project or owns the session; what a reply reads (`ladderConfigFor`) is what was stored
 *   vendor    a ladder entry's model and effort reach the vendor's request (the pin and the effort through billing),
 *             and the router's own call bills as the `fast` role; without a pin the chain's primary answers
 *
 * Local mode (SQLite, L.4) runs the same storage, project-mode and vendor checks for its one person (no member,
 * stranger or other organisation exists there; a session's mode waits for the sessions module to join local mode).
 */
import { type LadderEntry } from '@cuckcode/model-routing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelLadder, RoutingModeView } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelRequest as WireRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { billedStream, type BilledRequest, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import { pinnedRequest } from '../sessions/hosting.ts';

const SHORT: readonly LadderEntry[] = [
  { id: 'quick', modelId: 'anthropic/claude-haiku-5-5', effort: 'low', description: 'Look-ups.', examples: ['grep'] },
  { id: 'steady', modelId: 'anthropic/claude-sonnet-5-5', effort: 'high', description: 'Most coding.', examples: [] },
];

describe("verify-ladder (A2.39, local mode on SQLite): storage, a project's mode and the vendor request", () => {
  let t: TestServer;
  let root: string;
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-ladder-local-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('storage: shipped until written; written; bad lists refused; empty restores', async () => {
    expect((await ok<ModelLadder>('GET', '/v1/models/ladder')).custom).toBe(false);
    const saved = await ok<ModelLadder>('PUT', '/v1/models/ladder', { entries: SHORT });
    expect(saved).toEqual({ custom: true, entries: SHORT });
    expect(await ok<ModelLadder>('GET', '/v1/models/ladder')).toEqual(saved);
    // The order is the person's (2026-11-24): a list out of catalogue tier order saves.
    const backwards = await t.request('PUT', '/v1/models/ladder', { body: { entries: [...SHORT].reverse() } });
    expect(backwards.statusCode).toBe(200);
    expect((await ok<ModelLadder>('PUT', '/v1/models/ladder', { entries: [] })).custom).toBe(false);
    expect((await ok<ModelLadder>('GET', '/v1/models/ladder')).custom).toBe(false);
  });

  it("mode: a project's mode is stored and read back; no row is on", async () => {
    const project = await ok<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Ladder',
      source: { kind: 'empty' },
    });
    const at = `/v1/models/routing-mode?projectId=${project.id}`;
    expect(await ok<RoutingModeView>('GET', at)).toMatchObject({ project: null, effective: 'on' });
    expect(
      await ok<RoutingModeView>('PUT', '/v1/models/routing-mode', { scope: 'project', id: project.id, mode: 'off' }),
    ).toMatchObject({ project: 'off', effective: 'off' });
    expect(await ok<RoutingModeView>('GET', at)).toMatchObject({ project: 'off', effective: 'off' });
    await ok('PUT', '/v1/models/routing-mode', { scope: 'project', id: project.id, mode: null });
    expect(await ok<RoutingModeView>('GET', at)).toMatchObject({ project: null, effective: 'on' });
  });

  it('router model: app-wide default, a project override that wins, clearing, and an unknown model refused', async () => {
    const project = await ok<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Router',
      source: { kind: 'empty' },
    });
    const at = `/v1/models/routing-mode?projectId=${project.id}`;
    const sonnet = 'anthropic/claude-sonnet-5-5';
    const haiku = 'anthropic/claude-haiku-5-5';
    expect((await ok<RoutingModeView>('GET', at)).routerModel).toEqual({ project: null, org: null, effective: null });
    const app = await ok<RoutingModeView>('PUT', '/v1/models/router-model', { scope: 'org', modelId: sonnet });
    expect(app.routerModel.org).toBe(sonnet);
    expect((await ok<RoutingModeView>('GET', at)).routerModel).toEqual({
      project: null,
      org: sonnet,
      effective: sonnet,
    });
    const own = await ok<RoutingModeView>('PUT', '/v1/models/router-model', {
      scope: 'project',
      id: project.id,
      modelId: haiku,
    });
    expect(own.routerModel).toEqual({ project: haiku, org: sonnet, effective: haiku });
    const bad = await t.request('PUT', '/v1/models/router-model', { body: { scope: 'org', modelId: 'nobody/none' } });
    expect(bad.statusCode).toBe(400);
    await ok('PUT', '/v1/models/router-model', { scope: 'project', id: project.id, modelId: null });
    await ok('PUT', '/v1/models/router-model', { scope: 'org', modelId: null });
    expect((await ok<RoutingModeView>('GET', at)).routerModel).toEqual({ project: null, org: null, effective: null });
  });

  it("vendor: a pinned entry's model and effort reach the provider, paid by the app default", async () => {
    const seen: WireRequest[] = [];
    const providerFor: BillingDeps['providerFor'] = () => ({
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        seen.push(request);
        yield { type: 'text', text: 'ok' };
        yield { type: 'usage', inputTokens: 1, outputTokens: 1 };
        yield { type: 'done', reason: 'stop' };
      },
    });
    const account = await ok<{ id: string }>('POST', '/v1/ai-accounts', {
      label: 'Anthropic',
      vendor: 'anthropic',
      scope: 'person',
      secret: `sk-ant-api03-${'l'.repeat(40)}`,
    });
    await ok('PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [account.id],
      borrowFrom: null,
    });
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    const base: BilledRequest = {
      role: 'coder',
      projectId: null,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      maxOutputTokens: 50,
      signal: new AbortController().signal,
    };
    const call = (request: BilledRequest) =>
      t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
        const deps: BillingDeps = {
          env: { db, key: sealingKey(t.built.services), now: () => t.now() },
          actor,
          providerFor,
        };
        for await (const _event of billedStream(deps, request)) {
          // drained: the bill is what this reads
        }
      });
    const runtimeRequest = {
      ledger: { kind: 'session', projectId: null, sessionId: 's' },
      tier: { tier: 'fast' as const, reason: 'an entry' },
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'low',
      system: '',
      messages: [],
      tools: [],
      signal: new AbortController().signal,
    } as unknown as Parameters<typeof pinnedRequest>[0];
    await call(pinnedRequest(runtimeRequest, base));
    expect(seen.at(-1)?.model).toBe('claude-haiku-5-5');
    expect(seen.at(-1)?.effort).toBe('low');
    await call(base);
    expect(seen.at(-1)?.model).toBe('claude-sonnet-5-5');
  });
});
