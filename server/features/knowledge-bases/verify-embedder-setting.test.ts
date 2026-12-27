/**
 * One embedder setting that is really used (2026-11-25: Lab › Models › Embedder said while knowledge and memory embedded with the environment's Qwen3 Embedding 8B, and
 * the chain was ignored). Against stand-in vendors (an injected fetch), in local mode through the real routes:
 *
 *  1. with no Embedder chain, embedding uses the environment's (MEMORY_EMBEDDINGS_*), and the chain's row reports it as
 *     its default, with the model listed;
 *  2. a picked embedder no account serves STOPS embedding and says so: no embedder, the environment's is never used
 *     in its place (vectors of two embedders are never mixed);
 *  3. once an account serves it, embedding calls THAT account's base URL, with the Qwen3 instruct prefix on queries,
 *     its call is ledgered at $0 under that account, and the save queued a re-embed of the project's index and of
 *     memory's notes;
 *  4. the Embedder and the Reranker hold one model: a second entry is refused;
 *  5. the Reranker chain: its picked model is used through the account's base, and with no account it stops (never
 *     the environment's reranker in its place).
 *
 * Mutants (each fails the checks named): `pickedService` returning null (2, 3: the environment's embedder answers),
 * `embedderOutcome` falling back to `embedderPick` when stopped (2), dropping the `ONE_MODEL_ROLES` check (4).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, ModelChainList } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { EMBED_JOB, runReindexAll } from './index/jobs.ts';
import { embedQuery, knowledgeAI, rerankerChoice } from './ai.ts';
import { MEMORY_REEMBED_JOB } from '../memory/reembed.ts';
import { sealingKey } from '../accounts/context.ts';
import { chains } from '../models/service.ts';
import { inUseLookup } from './embedder-change.ts';

const ENV_URL = 'http://10.20.0.6:9000/v1';
const GATEWAY = 'http://10.20.0.5:8091/v1';
const ENV = {
  NODE_ENV: 'test',
  MEMORY_EMBEDDINGS_URL: ENV_URL,
  MEMORY_EMBEDDINGS_KEY: 'env-key-0000000000',
  MEMORY_EMBEDDINGS_MODEL: 'text-embedding-3-small',
};
const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID };

/** Two stand-in servers by URL: each records what it was sent. */
function standIns() {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fn = ((url: string, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
    sent.push({ url, body });
    if (url.endsWith('/rerank')) {
      const documents = (body['documents'] as unknown[] | undefined) ?? [];
      return Promise.resolve(
        Response.json({ results: documents.map((_, index) => ({ index, relevance_score: 1 - index / 10 })) }),
      );
    }
    const input = (body['input'] as string[] | undefined) ?? [];
    const dims = typeof body['dimensions'] === 'number' ? body['dimensions'] : 768;
    const vector = Array.from({ length: dims }, (_, i) => (i === 0 ? 1 : 0));
    return Promise.resolve(
      Response.json({ data: input.map((_, index) => ({ index, embedding: vector })), usage: { prompt_tokens: 5 } }),
    );
  }) as typeof fetch;
  return { fn, sent, at: (base: string) => sent.filter((call) => call.url.startsWith(base)) };
}

describe('the Embedder chain is the one embedder setting', () => {
  let t: TestServer;
  let projectId = '';
  beforeAll(async () => {
    t = await testServer({ LLM_CATALOGUE_REFRESH_HOURS: '0' });
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Idx', source: { kind: 'empty' } } });
    projectId = created.json<{ id: string }>().id;
    // every code project gets its index base (the start's step)
    await runReindexAll(t.built.services);
  }, 120_000);
  afterAll(async () => {
    await t.close();
  });

  const chainsOf = async () => (await t.request('GET', '/v1/models/chains')).json<ModelChainList>().chains;
  const putChain = (role: 'embedder' | 'reranker', modelIds: readonly string[]) =>
    t.request('PUT', '/v1/models/chains', {
      body: { role, featureKey: null, entries: modelIds.map((modelId) => ({ modelId, requires: [] })) },
    });

  it('1. no chain: the environment embeds, and the row says so', async () => {
    const vendors = standIns();
    const ai = await knowledgeAI(t.built.services, scope, { env: ENV, fetch: vendors.fn });
    expect(ai.embedder?.model).toBe('10.20.0.6/text-embedding-3-small');
    expect(ai.embedderInUse).toMatchObject({
      from: 'environment',
      state: 'ready',
      modelId: 'openai/text-embedding-3-small',
    });
    await embedQuery(ai.embedder, 'where is the cap?');
    expect(vendors.at(ENV_URL)).toHaveLength(1);
    // the Lab's row (the route reads the process env: a test process infers no embedder from it, so it is none there)
    const row = (await chainsOf()).find((chain) => chain.role === 'embedder');
    expect(row?.custom).toBe(false);
    expect(row?.inUse).toBeDefined();
  });

  it('2. a picked embedder no account serves stops embedding; the environment’s is never used instead', async () => {
    const put = await putChain('embedder', ['openai/qwen3-embedding-8b']);
    expect(put.statusCode, put.body).toBe(200);
    const vendors = standIns();
    const ai = await knowledgeAI(t.built.services, scope, { env: ENV, fetch: vendors.fn });
    expect(ai.embedder).toBeNull();
    expect(ai.embedderNote).toMatch(/never swapped/);
    expect(ai.embedderInUse).toMatchObject({
      from: 'chain',
      state: 'no-account',
      modelId: 'openai/qwen3-embedding-8b',
    });
    expect(await embedQuery(ai.embedder, 'where is the cap?')).toBeNull();
    expect(vendors.sent).toHaveLength(0);
    const row = (await chainsOf()).find((chain) => chain.role === 'embedder');
    expect(row).toMatchObject({ custom: true, inUse: { from: 'chain', state: 'no-account' } });
  });

  it('3. an account serving it: its base URL, the Qwen3 prefix, $0; a save keeps the vectors, Re-index everything re-embeds', async () => {
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: {
        label: 'Local models',
        vendor: 'local',
        scope: 'organization',
        secret: 'local-gateway-key',
        baseUrl: GATEWAY,
        serves: ['openai/qwen3-embedding-8b', 'openai/qwen3-reranker-0.6b'],
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const account = created.json<AiAccount>();
    // the project's index already holds vectors of another embedder (as an index that ran for weeks does)
    await sql`update knowledge_index_state set embed_model = ${'stored/qwen3-embedding-8b'}, embed_dims = 768
               where project_id = ${projectId}`.execute(t.handle.db);
    await sql`delete from knowledge_embedder_keep`.execute(t.handle.db);
    // saving the chain again (as the Lab does on Replace) re-embeds NOTHING by itself (2026-11-26)
    await sql`delete from jobs where type in (${EMBED_JOB}, ${MEMORY_REEMBED_JOB})`.execute(t.handle.db);
    expect((await putChain('embedder', ['openai/qwen3-embedding-8b'])).statusCode).toBe(200);
    const queuedBySave = await sql<{ n: number }>`
      select count(*) as n from jobs where type in (${EMBED_JOB}, ${MEMORY_REEMBED_JOB})`.execute(t.handle.db);
    expect(queuedBySave.rows[0]?.n ?? 0).toBe(0);
    const kept = (await chainsOf()).find((chain) => chain.role === 'embedder')?.inUse?.kept ?? null;
    expect(kept?.vectorsOf).toBe('stored/qwen3-embedding-8b');

    const vendors = standIns();
    const ai = await knowledgeAI(t.built.services, scope, { env: ENV, fetch: vendors.fn });
    expect(ai.embedderNote).toBeNull();
    // the new model embeds, under the id the kept vectors were made with
    expect(ai.embedder?.model).toBe(kept?.vectorsOf);
    expect(ai.embedder?.model).not.toBe('10.20.0.5/qwen3-embedding-8b');
    expect(ai.embedUsdPerMillionTokens).toBe(0);
    expect(ai.embedderInUse).toMatchObject({
      from: 'chain',
      state: 'ready',
      accountLabel: null,
      host: '10.20.0.5',
    });
    const before =
      (
        await sql<{ n: number }>`select count(*) as n from ai_ledger where feature = 'knowledge.embed'`.execute(
          t.handle.db,
        )
      ).rows[0]?.n ?? 0;
    expect(await embedQuery(ai.embedder, 'where is the cap?')).not.toBeNull();
    expect(vendors.at(ENV_URL)).toHaveLength(0);
    const call = vendors.at(GATEWAY)[0];
    expect(call?.url).toBe(`${GATEWAY}/embeddings`);
    expect(call?.body['model']).toBe('qwen3-embedding-8b');
    expect((call?.body['input'] as string[])[0]).toMatch(/^Instruct: .*\nQuery: where is the cap\?$/s);
    const rows = await sql<{ model_id: string; cost_usd: number | null; account_id: string | null }>`
      select model_id, cost_usd, account_id from ai_ledger where feature = 'knowledge.embed'
       order by created_at desc`.execute(t.handle.db);
    expect(rows.rows.length).toBe(before + 1);
    expect(rows.rows[0]).toMatchObject({ model_id: 'openai/qwen3-embedding-8b', account_id: account.id });
    expect(Number(rows.rows[0]?.cost_usd)).toBe(0);

    // Re-index everything: the kept vectors are forgotten, every index and memory are queued, the model's own id is used
    const reindexed = await t.request('POST', '/v1/models/embedder/reindex');
    expect(reindexed.statusCode, reindexed.body).toBe(200);
    expect((await chainsOf()).find((chain) => chain.role === 'embedder')?.inUse?.kept ?? null).toBeNull();
    const after = await knowledgeAI(t.built.services, scope, { env: ENV, fetch: standIns().fn });
    expect(after.embedder?.model).toBe('10.20.0.5/qwen3-embedding-8b');
    const jobs = await sql<{ type: string; dedupe_key: string | null }>`
      select type, dedupe_key from jobs where type in (${EMBED_JOB}, ${MEMORY_REEMBED_JOB})`.execute(t.handle.db);
    expect(jobs.rows.some((job) => job.type === MEMORY_REEMBED_JOB)).toBe(true);
    const base = await sql<{ id: string }>`
      select knowledge_base_id as id from knowledge_index_state where project_id = ${projectId}`.execute(t.handle.db);
    expect(base.rows[0]).toBeDefined();
    expect(
      jobs.rows.some((job) => job.type === EMBED_JOB && job.dedupe_key === `embed:${base.rows[0]?.id ?? ''}`),
    ).toBe(true);
  });

  it('4. the Embedder and the Reranker hold one model', async () => {
    const two = await putChain('embedder', ['openai/qwen3-embedding-8b', 'fireworks/qwen3-embedding-8b']);
    expect(two.statusCode).toBe(400);
    const wrongKind = await putChain('reranker', ['openai/qwen3-embedding-8b']);
    expect(wrongKind.statusCode).toBe(400);
  });

  it('5. the Reranker chain: its model through the account, or stopped', async () => {
    const vendors = standIns();
    // no reranker picked yet: the environment's order (none here)
    expect(
      (await rerankerChoice(t.built.services, t.handle.db, null, { fetch: vendors.fn }, LOCAL_ORG_ID)).picked,
    ).toBeNull();
    expect((await putChain('reranker', ['openai/qwen3-reranker-0.6b'])).statusCode).toBe(200);
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: false, roleId: '' };
    const chosen = await rerankerChoice(t.built.services, t.handle.db, actor, { fetch: vendors.fn });
    expect(chosen.choice?.source).toBe('chain');
    expect(chosen.choice?.reranker.model).toBe('qwen3-reranker-0.6b');
    await chosen.choice?.reranker.rerank({ query: 'cap', documents: ['a', 'b'] });
    expect(vendors.at(GATEWAY)[0]?.url).toBe(`${GATEWAY}/rerank`);
    // a picked reranker nobody serves: stopped, with no reranker in its place
    expect((await putChain('reranker', ['fireworks/qwen3-reranker-8b'])).statusCode).toBe(200);
    const stopped = await rerankerChoice(t.built.services, t.handle.db, actor, { fetch: vendors.fn });
    expect(stopped.choice).toBeNull();
    expect(stopped.note).toMatch(/never swapped/);
  });

  it('6. with no chain saved, the row lists the model the server’s settings give, as its default', async () => {
    expect((await putChain('embedder', [])).statusCode).toBe(200);
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: '' };
    const env = { db: t.handle.db, key: sealingKey(t.built.services), now: t.built.services.now };
    const lookup = inUseLookup(t.built.services, t.handle.db, { orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID });
    const listed = await chains(t.handle.db, env, actor, {
      inUse: async (role) =>
        role === 'embedder'
          ? {
              ...(await lookup(role)),
              modelId: 'openai/text-embedding-3-small',
              model: 'text-embedding-3-small',
              from: 'environment',
              state: 'ready',
            }
          : lookup(role),
    });
    const row = listed.chains.find((chain) => chain.role === 'embedder');
    expect(row).toMatchObject({
      custom: false,
      entries: [{ modelId: 'openai/text-embedding-3-small', status: 'ok' }],
      inUse: { from: 'environment' },
    });
    expect(listed.chains.some((chain) => chain.role === 'reranker')).toBe(true);
  });
});
