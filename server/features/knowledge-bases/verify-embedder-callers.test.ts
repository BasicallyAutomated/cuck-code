/**
 * Review of the one embedder setting (2026-11-25): no caller still embeds or reranks from the environment while
 * the Embedder or Reranker chain names another model.
 *
 *  1. Statically: outside the one resolver (./ai.ts) nothing in the server builds an embedder or a reranker; the
 *     environment's own builder (`embedderFromEnv`) is only read to LABEL legacy vectors (./index/jobs.ts), never to
 *     embed with.
 *  2. Through the real entry points with the environment's embedder set (MEMORY_EMBEDDINGS_*, the process env every
 *     caller reads): memory's engine (`engineFor`: recall, remember, the memory jobs), the index's embedding job and
 *     the reranker all call the picked model at the account that serves it, in the gateway's shapes
 *     (`POST {base}/embeddings {model, input:[…]}`, `POST {base}/rerank {model, query, documents, top_n}`), and never
 *     the environment's URL. Control: before a chain is picked, the same entry point calls the environment's.
 *  3. An account that NAMES the model in `serves` pays before one that serves it only by vendor (an OpenAI key with
 *     no list would answer the gateway's `openai/qwen3-embedding-8b` with a 404). Mutant: drop the ordering in
 *     `accountKeyForModel` and check 2 calls the OpenAI stand-in.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { engineFor } from '../memory/engine-for.ts';
import { reembedPage } from '../memory/reembed.ts';
import { knowledgeAI, rerankerChoice } from './ai.ts';
import { runEmbedJob, runReindexAll } from './index/jobs.ts';

const SERVER = join(import.meta.dirname, '..', '..');

/** Files that may build an embedder or a reranker, and why. */
const ALLOWED: Readonly<Record<string, string>> = {
  'features/knowledge-bases/ai.ts': 'the one resolver: the chain first, the environment only with no chain',
  'features/memory/engine.ts': 'defines embedderFromEnv (read only to label legacy vectors)',
  'features/knowledge-bases/eval/run-eval.ts': 'an offline evaluation script, run by hand with its own env',
  'features/knowledge-bases/eval/probe-determinism.ts': 'an offline probe script, run by hand',
};
const BUILDS = /new (ApiEmbedder|FireworksReranker|CohereCompatibleReranker|VoyageReranker)\b|chooseEmbedder\(/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('1. nothing but the resolver builds an embedder or a reranker', () => {
  it('builders are only in the allowed files, and embedderFromEnv only labels legacy vectors', () => {
    const offenders: string[] = [];
    const fromEnv: string[] = [];
    for (const file of sources(SERVER)) {
      const rel = relative(SERVER, file);
      if (rel.startsWith('test/')) continue;
      const text = readFileSync(file, 'utf8');
      if (BUILDS.test(text) && ALLOWED[rel] === undefined) offenders.push(rel);
      if (text.includes('embedderFromEnv(') && rel !== 'features/memory/engine.ts') fromEnv.push(rel);
    }
    expect(offenders).toEqual([]);
    expect(fromEnv).toEqual(['features/knowledge-bases/index/jobs.ts']);
    const jobs = readFileSync(join(SERVER, 'features/knowledge-bases/index/jobs.ts'), 'utf8');
    // its one use: the legacy vectors' provenance, passed to migrateLegacy and nothing else
    expect(jobs.match(/embedderFromEnv\(\)/g)).toHaveLength(1);
    expect(jobs).toMatch(/const legacy = embedderFromEnv\(\);\s*const migrated = await migrateLegacy\(/);
  });
});

const ENV_URL = 'http://10.30.0.6:9000/v1';
const GATEWAY = 'http://10.30.0.5:8091/v1';
const OPENAI = 'http://10.30.0.7:8000/v1';
const ENV_VARS = {
  MEMORY_EMBEDDINGS_URL: ENV_URL,
  MEMORY_EMBEDDINGS_KEY: 'env-key-0000000000',
  MEMORY_EMBEDDINGS_MODEL: 'text-embedding-3-small',
} as const;

describe('2–3. every entry point calls the picked model, never the environment’s', () => {
  let t: TestServer;
  let projectBase = '';
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const saved = new Map<string, string | undefined>();
  beforeAll(async () => {
    for (const [key, value] of Object.entries(ENV_VARS)) {
      saved.set(key, process.env[key]);
      process.env[key] = value;
    }
    vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      sent.push({ url: String(url), body });
      if (String(url).endsWith('/rerank')) {
        const documents = (body['documents'] as unknown[] | undefined) ?? [];
        return Promise.resolve(
          Response.json({ results: documents.map((_, index) => ({ index, relevance_score: 1 - index / 10 })) }),
        );
      }
      const input = (body['input'] as string[] | undefined) ?? [];
      const dims = typeof body['dimensions'] === 'number' ? body['dimensions'] : 768;
      const vector = Array.from({ length: dims }, (_, i) => (i === 0 ? 1 : 0));
      return Promise.resolve(
        Response.json({ data: input.map((_, index) => ({ index, embedding: vector })), usage: { prompt_tokens: 3 } }),
      );
    });
    t = await testServer({ LLM_CATALOGUE_REFRESH_HOURS: '0' });
    const created = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Calls', source: { kind: 'empty' } },
    });
    const projectId = created.json<{ id: string }>().id;
    await runReindexAll(t.built.services);
    const base = await sql<{ id: string }>`
      select knowledge_base_id as id from knowledge_index_state where project_id = ${projectId}`.execute(t.handle.db);
    projectBase = base.rows[0]?.id ?? '';
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllGlobals();
    for (const [key, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
    await t.close();
  });

  const at = (base: string) => sent.filter((call) => call.url.startsWith(base));
  const memoryEmbedder = async () => (await engineFor(t.handle.db, LOCAL_ORG_ID, t.built.services, {})).host.embedder;

  it('control: with no chain, memory embeds with the environment’s embedder', async () => {
    sent.length = 0;
    const embedder = await memoryEmbedder();
    expect(embedder?.model).toBe('10.30.0.6/text-embedding-3-small');
    await embedder?.embed(['a note']);
    expect(at(ENV_URL)).toHaveLength(1);
  });

  it('picked: memory, the memory re-embed, the index job and the reranker all use the chain’s model', async () => {
    // An OpenAI-compatible key with no `serves` (it serves every openai/* id by vendor), saved FIRST …
    const openai = await t.request('POST', '/v1/ai-accounts', {
      body: {
        label: 'OpenAI',
        vendor: 'openai-compatible',
        scope: 'organization',
        secret: 'sk-openai',
        baseUrl: OPENAI,
      },
    });
    expect(openai.statusCode, openai.body).toBe(200);
    // … then the person's own gateway, which names both models
    const gateway = await t.request('POST', '/v1/ai-accounts', {
      body: {
        label: 'buildbox local models',
        vendor: 'local',
        scope: 'organization',
        secret: 'local-gateway-key',
        baseUrl: GATEWAY,
        serves: ['openai/qwen3-embedding-8b', 'openai/qwen3-reranker-0.6b'],
      },
    });
    expect(gateway.statusCode, gateway.body).toBe(200);
    for (const [role, modelId] of [
      ['embedder', 'openai/qwen3-embedding-8b'],
      ['reranker', 'openai/qwen3-reranker-0.6b'],
    ] as const) {
      const put = await t.request('PUT', '/v1/models/chains', {
        body: { role, featureKey: null, entries: [{ modelId, requires: [] }] },
      });
      expect(put.statusCode, put.body).toBe(200);
    }
    sent.length = 0;

    // memory (recall, remember and every memory job build their engine through engineFor)
    const embedder = await memoryEmbedder();
    expect(embedder?.model).toBe('10.30.0.5/qwen3-embedding-8b');
    await embedder?.embed(['a note']);
    // the re-embed of notes compares against the chain's model, not the environment's
    expect(await reembedPage(t.built.services, LOCAL_ORG_ID, null)).toEqual({ queued: 0, last: null });
    // the index job (and every search: knowledgeAI with no env given reads the process env)
    const ai = await knowledgeAI(t.built.services, { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID });
    expect(ai.embedder?.model).toBe('10.30.0.5/qwen3-embedding-8b');
    await ai.embedder?.embed(['a chunk']);
    await runEmbedJob(t.built.services, projectBase);
    // the reranker
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: false, roleId: '' };
    const { choice } = await rerankerChoice(t.built.services, t.handle.db, actor);
    await choice?.reranker.rerank({ query: 'cap', documents: ['a', 'b'] });

    expect(at(ENV_URL)).toHaveLength(0);
    expect(at(OPENAI)).toHaveLength(0);
    const embeds = at(GATEWAY).filter((call) => call.url === `${GATEWAY}/embeddings`);
    expect(embeds.length).toBeGreaterThanOrEqual(2);
    for (const call of embeds) {
      expect(call.body['model']).toBe('qwen3-embedding-8b');
      expect(Array.isArray(call.body['input'])).toBe(true);
    }
    const rerank = at(GATEWAY).find((call) => call.url === `${GATEWAY}/rerank`);
    expect(rerank?.body).toEqual({ model: 'qwen3-reranker-0.6b', query: 'cap', documents: ['a', 'b'], top_n: 2 });
  });
});
