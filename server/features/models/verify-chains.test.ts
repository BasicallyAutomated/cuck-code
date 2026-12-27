/**
 * Chains by job (Lab › Models), against the real server and database:
 *
 *   defaults   each job's default comes from the accounts this person can bill and the models the vendors still list:
 *              no account, no default; an Anthropic and a Fireworks account give Claude and Fireworks models only,
 *              never OpenAI, Ollama or a retired model
 *   editing    a chain is saved whole (add, remove, replace, reorder): an unknown model and ADDING a retired one are
 *              refused, a model nobody pays for may be saved and is marked `no-account`, a retired model already in
 *              the chain may stay and is marked `not-listed`, an empty list restores the default
 *   run time   a call skips an entry nobody pays for and one the vendor retired, and its hops say so (control: the
 *              payable model then answers in its own tier, where before the unpaid one pinned the tier)
 */
import {
  DEFAULT_CATALOGUE,
  liveCatalogue,
  setLiveCatalogue,
  type CatalogueEntry,
  type LiveCatalogue,
} from '@cuckcode/model-routing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelChain, ModelChainList } from '../../../src/api/contract/index.ts';
import type { ModelEvent } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { billedStream, type BilledEvent, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';

const RETIRED = new Set(['fireworks/kimi-k2', 'fireworks/qwen3-coder']);
const listing = (retired: ReadonlySet<string>): LiveCatalogue => ({
  entries: DEFAULT_CATALOGUE.filter(
    (entry: CatalogueEntry) => (entry.vendor === 'anthropic' || entry.vendor === 'fireworks') && !retired.has(entry.id),
  ),
  listedVendors: new Set(['anthropic', 'fireworks']),
  createdAt: new Map(),
});

describe('verify-chains: defaults from accounts and the live catalogue, editing, the run-time skip', () => {
  let t: TestServer;
  const accountIds: string[] = [];
  const before = liveCatalogue();
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const chainOf = async (role: string): Promise<ModelChain> => {
    const list = await ok<ModelChainList>('GET', '/v1/models/chains');
    const found = list.chains.find((chain) => chain.role === role && chain.featureKey === null);
    if (found === undefined) throw new Error(`no ${role} chain`);
    return found;
  };
  const account = (vendor: string, secret: string) =>
    ok<{ id: string }>('POST', '/v1/ai-accounts', { label: vendor, vendor, scope: 'person', secret });

  beforeAll(async () => {
    t = await testServer({ LLM_CATALOGUE_REFRESH_HOURS: '0' });
    setLiveCatalogue(listing(RETIRED));
  });
  afterAll(async () => {
    setLiveCatalogue(before.entries.length === 0 ? null : before);
    await t.close();
  });

  it('defaults: no account, no default model; then Claude and Fireworks only', async () => {
    // Control first: with no account at all, a default names nothing (and nothing OpenAI).
    expect((await chainOf('planner')).entries).toEqual([]);
    accountIds.push((await account('anthropic', `sk-ant-api03-${'c'.repeat(40)}`)).id);
    expect((await chainOf('planner')).entries.map((entry) => entry.modelId)).toEqual([
      'anthropic/claude-opus-5-5',
      'anthropic/claude-fable-5-2',
    ]);
    accountIds.push((await account('fireworks', `fw_${'f'.repeat(40)}`)).id);
    const list = await ok<ModelChainList>('GET', '/v1/models/chains');
    for (const chain of list.chains) {
      expect(chain.custom).toBe(false);
      for (const entry of chain.entries) {
        expect(entry.modelId).toMatch(/^(anthropic|fireworks)\//);
        expect(RETIRED.has(entry.modelId)).toBe(false);
        expect(entry.status).toBe('ok');
      }
    }
    expect((await chainOf('planner')).entries.map((entry) => entry.modelId)).toEqual([
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
      'anthropic/claude-fable-5-2',
      'fireworks/kimi-k3p1-pro',
    ]);
    expect((await chainOf('coder')).entries.map((entry) => entry.modelId)).toEqual([
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
    ]);
    // The Embedder lists what knowledge really embeds with (no chain saved: the Fireworks key, Qwen3 Embedding 8B),
    // and says where it comes from (2026-11-25: it said no model could do the job while that one was in use).
    const embedder = await chainOf('embedder');
    expect(embedder.entries.map((entry) => [entry.modelId, entry.status])).toEqual([
      ['fireworks/qwen3-embedding-8b', 'ok'],
    ]);
    expect(embedder.inUse).toMatchObject({
      from: 'environment',
      state: 'ready',
      modelId: 'fireworks/qwen3-embedding-8b',
    });
  });

  it('editing: unknown and newly retired models refused; unpaid kept and marked; retired already in it stays', async () => {
    const put = (entries: readonly string[]) =>
      t.request('PUT', '/v1/models/chains', {
        body: { role: 'reviewer', featureKey: null, entries: entries.map((modelId) => ({ modelId, requires: [] })) },
      });
    expect((await put(['nope/not-a-model'])).statusCode).toBe(400);
    expect((await put(['anthropic/claude-sonnet-5-5', 'fireworks/kimi-k2'])).statusCode).toBe(400);
    expect((await put(['anthropic/claude-sonnet-5-5', 'anthropic/claude-sonnet-5-5'])).statusCode).toBe(400);

    // Add (GPT-5, no account here), replace (Sonnet → Opus), remove (GLM): one save of the whole list.
    const saved = (await put(['anthropic/claude-opus-5-5', 'openai/gpt-5'])).json<ModelChain>();
    expect(saved.custom).toBe(true);
    expect(saved.entries.map((entry) => [entry.modelId, entry.status])).toEqual([
      ['anthropic/claude-opus-5-5', 'ok'],
      ['openai/gpt-5', 'no-account'],
    ]);
    expect((await chainOf('reviewer')).entries).toEqual(saved.entries);

    // Kimi K2 saved while Fireworks still listed it, then retired: shown as retired, and a reorder may keep it.
    setLiveCatalogue(listing(new Set(['fireworks/qwen3-coder'])));
    expect((await put(['anthropic/claude-opus-5-5', 'fireworks/kimi-k2'])).statusCode).toBe(200);
    setLiveCatalogue(listing(RETIRED));
    expect((await chainOf('reviewer')).entries.map((entry) => entry.status)).toEqual(['ok', 'not-listed']);
    expect((await put(['fireworks/kimi-k2', 'anthropic/claude-opus-5-5'])).statusCode).toBe(200);

    // An untouched default is not a row: restoring gives the default built for these accounts.
    const restored = (await put([])).json<ModelChain>();
    expect(restored.custom).toBe(false);
    expect(restored.entries.map((entry) => entry.modelId)).toEqual([
      'anthropic/claude-haiku-5-5',
      'fireworks/glm-5p3-flash',
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
    ]);
    expect(restored.entries.map((entry) => entry.effort)).toEqual(['low', 'low', 'low', 'low']);
  });

  it('run time: an unpaid and a retired entry are skipped with hops saying why; the payable one answers', async () => {
    await ok('PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: ['openai/gpt-5', 'anthropic/claude-sonnet-5-5'].map((modelId) => ({ modelId, requires: ['tools'] })),
    });
    // Kimi K2 cannot be added any more; put it in as a stored row from before its retirement would have been.
    setLiveCatalogue(listing(new Set(['fireworks/qwen3-coder'])));
    await ok('PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: ['openai/gpt-5', 'fireworks/kimi-k2', 'anthropic/claude-sonnet-5-5'].map((modelId) => ({
        modelId,
        requires: ['tools'],
      })),
    });
    setLiveCatalogue(listing(RETIRED));
    await ok('PUT', '/v1/ai-pools', { level: 'person', ownerId: LOCAL_USER_ID, accountIds, borrowFrom: null });
    const asked: string[] = [];
    const providerFor: BillingDeps['providerFor'] = () => ({
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        asked.push(request.model);
        yield { type: 'text', text: 'ok' };
        yield { type: 'usage', inputTokens: 1, outputTokens: 1 };
        yield { type: 'done', reason: 'stop' };
      },
    });
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    const events: BilledEvent[] = [];
    await t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
      const deps: BillingDeps = {
        env: { db, key: sealingKey(t.built.services), now: () => t.now() },
        actor,
        providerFor,
      };
      for await (const event of billedStream(deps, {
        role: 'coder',
        projectId: null,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        maxOutputTokens: 50,
        signal: new AbortController().signal,
      }))
        events.push(event);
    });
    expect(asked).toEqual(['claude-sonnet-5-5']);
    const billed = events.find((event) => event.type === 'billed');
    if (billed?.type !== 'billed') throw new Error('not billed');
    expect(billed.tier).toBe('standard');
    expect(billed.hops.map((hop) => [hop.modelId, hop.trigger, hop.detail])).toEqual([
      ['openai/gpt-5', 'account-unavailable', 'no-account'],
      ['fireworks/kimi-k2', 'not-listed', 'its vendor no longer lists it'],
      ['anthropic/claude-sonnet-5-5', null, null],
    ]);
  });

  it('chain-entry effort: stored, shown, applied to the call that walks the entry, and a call’s own effort wins', async () => {
    const put = (entries: readonly object[]) =>
      ok<ModelChain>('PUT', '/v1/models/chains', { role: 'reviewer', featureKey: null, entries });
    const saved = await put([
      { modelId: 'anthropic/claude-sonnet-5-5', requires: [], effort: 'low' },
      { modelId: 'fireworks/glm-5p3', requires: [] },
    ]);
    expect(saved.entries.map((entry) => entry.effort)).toEqual(['low', null]);
    expect((await chainOf('reviewer')).entries.map((entry) => entry.effort)).toEqual(['low', null]);
    const catalogue = await ok<{ models: { id: string; effortControl: boolean }[] }>('GET', '/v1/models/catalogue');
    expect(catalogue.models.find((model) => model.id === 'anthropic/claude-sonnet-5-5')?.effortControl).toBe(true);
    expect(catalogue.models.some((model) => !model.effortControl)).toBe(true);
    await ok('PUT', '/v1/ai-pools', { level: 'person', ownerId: LOCAL_USER_ID, accountIds, borrowFrom: null });
    const efforts: unknown[] = [];
    const providerFor: BillingDeps['providerFor'] = () => ({
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        efforts.push(request.effort ?? null);
        yield { type: 'text', text: 'ok' };
        yield { type: 'done', reason: 'stop' };
      },
    });
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    const run = async (effort?: 'high'): Promise<void> => {
      await t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
        const deps: BillingDeps = {
          env: { db, key: sealingKey(t.built.services), now: () => t.now() },
          actor,
          providerFor,
        };
        for await (const event of billedStream(deps, {
          role: 'reviewer',
          projectId: null,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          maxOutputTokens: 50,
          ...(effort === undefined ? {} : { effort }),
          signal: new AbortController().signal,
        }))
          expect(event).toBeDefined();
      });
    };
    await run();
    await run('high');
    expect(efforts).toEqual(['low', 'high']);
  });
});
