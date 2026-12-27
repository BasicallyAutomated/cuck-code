/**
 * A local embedder and reranker for the knowledge index (2026-11-25: buildbox's Qwen3-Embedding-8B Q4 and
 * Qwen3-Reranker-0.6B behind an OpenAI-compatible gateway on the LAN), against stand-ins:
 *
 *  1. a Qwen3-Embedding query is sent as `Instruct: … Query: …`, a document plain; another model's query plain;
 *  2. limits: 16 texts and a minute against a local or OpenAI-compatible server, 64 and 15 s against a vendor's API,
 *     MEMORY_EMBEDDINGS_BATCH / _TIMEOUT_MS when set, and an unusable value ignored;
 *  3. the embedder's id names where it runs (`10.20.12.141/qwen3-embedding-8b`), a vendor's stays its model name,
 *     a LAN server costs nothing (the spend guard never waits), and its batch size reaches the index;
 *  4. a 503 `model_loading` (the gateway's cold start) is waited out; a 503 that is not loading is not;
 *  5. the openai-compatible reranker speaks llama.cpp's /v1/rerank: `{model, query, documents, top_n}` in,
 *     `results[].index` / `relevance_score` out; an answer in another shape is refused, never misread.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiEmbedder, embeddingQueryText, embeddingText, takesQueryInstruction } from '@cuckcode/memory';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { embedLimits } from '../memory/engine.ts';
import { embedderIdOf, embedQuery, knowledgeAI, rerankerChoice, selfHostedUrl, vendorOfUrl } from './ai.ts';

const GATEWAY = 'http://10.20.12.141:8091/v1';
const LOCAL_ENV = {
  NODE_ENV: 'test',
  MEMORY_EMBEDDINGS_URL: GATEWAY,
  MEMORY_EMBEDDINGS_KEY: 'local-0000000000',
  MEMORY_EMBEDDINGS_MODEL: 'qwen3-embedding-8b',
};

/** An OpenAI-compatible /embeddings stand-in that records every input and answers 768-dimension vectors. */
function embeddingsServer(answers: ((input: readonly string[]) => Response)[] = []) {
  const inputs: (readonly string[])[] = [];
  const urls: string[] = [];
  const fn = ((url: string, init?: RequestInit): Promise<Response> => {
    urls.push(url);
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      input: string[];
      dimensions?: number;
    };
    inputs.push(body.input);
    const next = answers.shift();
    if (next !== undefined) return Promise.resolve(next(body.input));
    const vector = Array.from({ length: body.dimensions ?? 768 }, (_, i) => (i === 0 ? 1 : 0));
    return Promise.resolve(
      Response.json({
        data: body.input.map((_, index) => ({ index, embedding: vector })),
        usage: { prompt_tokens: 3 },
      }),
    );
  }) as typeof fetch;
  return { fn, inputs, urls };
}

describe('1. the query instruction', () => {
  it('wraps a Qwen3-Embedding query, never a document, never another model', () => {
    for (const model of [
      'qwen3-embedding-8b',
      'accounts/fireworks/models/qwen3-embedding-8b',
      '10.20.12.141/qwen3-embedding-8b',
      'Qwen3-Embedding-0.6B',
    ])
      expect(takesQueryInstruction(model), model).toBe(true);
    expect(embeddingQueryText('qwen3-embedding-8b', 'where is the session cap read?')).toBe(
      'Instruct: Given a developer question, retrieve the code or documentation passages that answer it\n' +
        'Query: where is the session cap read?',
    );
    // control: models that take no instruction get the query as it is
    for (const model of ['text-embedding-3-small', 'nomic-embed-text', 'cc-test-hash-v1'])
      expect(embeddingQueryText(model, 'where is the cap?'), model).toBe('where is the cap?');
    // a stored note is embedded plain, whatever the model
    expect(
      embeddingText({
        anchor: { kind: 'project' } as never,
        categoryId: null,
        kind: 'fact',
        text: 'x',
        toolName: null,
      }),
    ).not.toMatch(/Instruct:/);
  });
});

describe('2. limits for a local or a vendor embedder', () => {
  it('picks 16 / 60 s for a server, 64 / 15 s for a vendor, and reads the overrides', () => {
    expect(embedLimits(GATEWAY, {})).toEqual({ batchSize: 16, timeoutMs: 60_000 });
    expect(embedLimits('http://127.0.0.1:8080/v1', {})).toEqual({ batchSize: 16, timeoutMs: 60_000 });
    expect(embedLimits('https://api.fireworks.ai/inference/v1', {})).toEqual({ batchSize: 64, timeoutMs: 15_000 });
    expect(embedLimits('https://api.openai.com/v1', {})).toEqual({ batchSize: 64, timeoutMs: 15_000 });
    expect(embedLimits(GATEWAY, { MEMORY_EMBEDDINGS_BATCH: '8', MEMORY_EMBEDDINGS_TIMEOUT_MS: '90000' })).toEqual({
      batchSize: 8,
      timeoutMs: 90_000,
    });
    // unusable values are ignored, never a zero batch or a zero deadline
    for (const bad of ['0', '-4', 'many', '1.5', '999'])
      expect(embedLimits(GATEWAY, { MEMORY_EMBEDDINGS_BATCH: bad, MEMORY_EMBEDDINGS_TIMEOUT_MS: bad })).toEqual({
        batchSize: 16,
        timeoutMs: 60_000,
      });
  });
});

describe('3. the local embedder through the knowledge index', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });
  const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID };

  it('names where it runs, costs nothing on the LAN, and batches 16', async () => {
    expect(vendorOfUrl(GATEWAY)).toBe('10.20.12.141');
    expect(selfHostedUrl(GATEWAY)).toBe(true);
    expect(selfHostedUrl('http://localhost:8080/v1')).toBe(true);
    expect(selfHostedUrl('http://gpu-box:8091/v1')).toBe(true);
    // control: a vendor's API and a public host are not self-hosted
    expect(selfHostedUrl('https://api.fireworks.ai/inference/v1')).toBe(false);
    expect(selfHostedUrl('https://embeddings.example.com/v1')).toBe(false);
    expect(selfHostedUrl('http://8.8.8.8/v1')).toBe(false);
    expect(embedderIdOf('fireworks', 'accounts/fireworks/models/qwen3-embedding-8b')).toBe(
      'accounts/fireworks/models/qwen3-embedding-8b',
    );
    expect(embedderIdOf('10.20.12.141', 'qwen3-embedding-8b')).toBe('10.20.12.141/qwen3-embedding-8b');

    const server = embeddingsServer();
    const ai = await knowledgeAI(t.built.services, scope, { env: LOCAL_ENV, fetch: server.fn });
    expect(ai.embedderNote).toBeNull();
    expect(ai.embedder?.model).toBe('10.20.12.141/qwen3-embedding-8b');
    expect(ai.embedder?.dimensions).toBe(768);
    expect(ai.embedUsdPerMillionTokens).toBe(0);
    expect(ai.embedBatchSize).toBe(16);

    // a vendor's embedder keeps its model name as its id (its vectors stay valid) and its price
    const fw = await knowledgeAI(t.built.services, scope, {
      env: {
        NODE_ENV: 'test',
        MEMORY_EMBEDDINGS_URL: 'https://api.fireworks.ai/inference/v1',
        MEMORY_EMBEDDINGS_KEY: 'fw-0000000000',
        MEMORY_EMBEDDINGS_MODEL: 'accounts/fireworks/models/qwen3-embedding-8b',
      },
      fetch: embeddingsServer().fn,
    });
    expect(fw.embedder?.model).toBe('accounts/fireworks/models/qwen3-embedding-8b');
    expect(fw.embedUsdPerMillionTokens).toBeGreaterThan(0);
    expect(fw.embedBatchSize).toBe(64);
  });

  it('MEMORY_EMBEDDINGS_VECTOR_ID keeps another server’s vectors: the local embedder under Fireworks’ id, free, on the LAN', async () => {
    const server = embeddingsServer();
    const ai = await knowledgeAI(t.built.services, scope, {
      env: {
        ...LOCAL_ENV,
        MEMORY_EMBEDDINGS_MODEL: 'accounts/fireworks/models/qwen3-embedding-8b',
        MEMORY_EMBEDDINGS_VECTOR_ID: 'accounts/fireworks/models/qwen3-embedding-8b',
      },
      fetch: server.fn,
    });
    expect(ai.embedderNote).toBeNull();
    expect(ai.embedder?.model).toBe('accounts/fireworks/models/qwen3-embedding-8b');
    expect(ai.embedUsdPerMillionTokens).toBe(0);
    expect(ai.embedBatchSize).toBe(16);
    // control: without it the same server's vectors are its own (a re-embed)
    const own = await knowledgeAI(t.built.services, scope, {
      env: { ...LOCAL_ENV, MEMORY_EMBEDDINGS_MODEL: 'accounts/fireworks/models/qwen3-embedding-8b' },
      fetch: embeddingsServer().fn,
    });
    expect(own.embedder?.model).toBe('10.20.12.141/accounts/fireworks/models/qwen3-embedding-8b');
  });

  it('sends a search query with the instruction and a passage plain', async () => {
    const server = embeddingsServer();
    const ai = await knowledgeAI(t.built.services, scope, { env: LOCAL_ENV, fetch: server.fn });
    const vector = await embedQuery(ai.embedder, 'where is the refresh cap read?');
    expect(vector).toHaveLength(768);
    expect(server.urls[0]).toBe(`${GATEWAY}/embeddings`);
    expect(server.inputs[0]).toEqual([
      'Instruct: Given a developer question, retrieve the code or documentation passages that answer it\n' +
        'Query: where is the refresh cap read?',
    ]);
    await ai.embedder?.embed(['export function cap() {}']);
    expect(server.inputs[1]).toEqual(['export function cap() {}']);
  });

  it('control: an embedder that takes no instruction gets the bare query', async () => {
    const server = embeddingsServer();
    const ai = await knowledgeAI(t.built.services, scope, {
      env: { ...LOCAL_ENV, MEMORY_EMBEDDINGS_MODEL: 'nomic-embed-text' },
      fetch: server.fn,
    });
    await embedQuery(ai.embedder, 'where is the refresh cap read?');
    expect(server.inputs[0]).toEqual(['where is the refresh cap read?']);
  });
});

describe('4. a model still loading', () => {
  const loading = () =>
    Response.json({ error: { type: 'model_loading', message: 'loading the model', code: 503 } }, { status: 503 });
  const unavailable = () =>
    Response.json({ error: { type: 'model_unavailable', message: 'could not start', code: 503 } }, { status: 503 });
  const embedder = (fetchFn: typeof fetch, waits: number[]) =>
    new ApiEmbedder({
      baseUrl: GATEWAY,
      apiKey: 'k-503-test',
      model: 'qwen3-embedding-8b',
      dimensions: 768,
      fetch: fetchFn,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });

  it('waits out a 503 model_loading and answers', async () => {
    const server = embeddingsServer([loading, loading, loading]);
    const waits: number[] = [];
    const vectors = await embedder(server.fn, waits).embed(['a', 'b']);
    expect(vectors).toHaveLength(2);
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it('control: a 503 that is not loading fails at once', async () => {
    const server = embeddingsServer([unavailable, unavailable]);
    const waits: number[] = [];
    await expect(embedder(server.fn, waits).embed(['a'])).rejects.toMatchObject({ status: 503 });
    expect(waits).toEqual([]);
    expect(server.inputs).toHaveLength(1);
  });
});

describe('5. the openai-compatible reranker against a llama.cpp stand-in', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({
      KNOWLEDGE_RERANK_PROVIDER: 'openai-compatible',
      KNOWLEDGE_RERANK_URL: GATEWAY,
      KNOWLEDGE_RERANK_KEY: 'local-rerank-0000000000',
      KNOWLEDGE_RERANK_MODEL: 'qwen3-reranker-0.6b',
    });
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });

  /** llama.cpp's /v1/rerank: the answer it gives (`results`, `relevance_score`, usage), scored by word overlap. */
  function llamaCpp(shape: 'llama.cpp' | 'voyage' = 'llama.cpp') {
    const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
    const fn = ((url: string, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        query: string;
        documents: string[];
        top_n: number;
      };
      calls.push({ url, auth: new Headers(init?.headers).get('authorization'), body });
      const scored = body.documents
        .map((document, index) => ({
          index,
          relevance_score: document.split(' ').filter((word) => body.query.includes(word)).length / 10,
        }))
        .sort((a, b) => b.relevance_score - a.relevance_score)
        .slice(0, body.top_n);
      return Promise.resolve(
        Response.json(
          shape === 'llama.cpp'
            ? {
                model: 'qwen3-reranker-0.6b',
                object: 'list',
                usage: { prompt_tokens: 42, total_tokens: 42 },
                results: scored,
              }
            : { data: scored, usage: { total_tokens: 42 } },
        ),
      );
    }) as typeof fetch;
    return { fn, calls };
  }

  it('sends {model, query, documents, top_n} to /v1/rerank and reads results[].index and relevance_score', async () => {
    const server = llamaCpp();
    const { choice, note } = await rerankerChoice(t.built.services, t.handle.db, null, { fetch: server.fn });
    expect(note).toBeNull();
    expect(choice?.reranker.id).toBe('10.20.12.141:qwen3-reranker-0.6b');
    const answer = await choice?.reranker.rerank({
      query: 'refresh token cap',
      documents: ['the weather today', 'the refresh token cap is read here', 'a cap'],
    });
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.url).toBe(`${GATEWAY}/rerank`);
    expect(server.calls[0]?.auth).toBe('Bearer local-rerank-0000000000');
    expect(server.calls[0]?.body).toEqual({
      model: 'qwen3-reranker-0.6b',
      query: 'refresh token cap',
      documents: ['the weather today', 'the refresh token cap is read here', 'a cap'],
      top_n: 3,
    });
    expect(answer?.results.map((result) => result.index)).toEqual([1, 2, 0]);
    expect(answer?.results[0]?.score).toBeCloseTo(0.3);
    expect(answer?.usage).toEqual({ inputTokens: 42 });
  });

  it('control: an answer in another shape is refused, never misread', async () => {
    const server = llamaCpp('voyage');
    const { choice } = await rerankerChoice(t.built.services, t.handle.db, null, { fetch: server.fn });
    await expect(choice?.reranker.rerank({ query: 'cap', documents: ['a cap', 'b'] })).rejects.toThrow(/results/);
  });
});
