/**
 * The rerankers (packages/memory/src/rerank.ts, A5.40), against recorded answers in each vendor's published shape:
 *
 *  - Fireworks reads `data[]` (never `results[]`), sends ONLY the declared fields (its schema refuses unknown ones),
 *    puts the instruction in `task`, batches at 50 and offsets the indexes, cuts each document, sums the tokens;
 *  - Cohere-compatible reads `results[]`; Voyage reads `data[]` with `top_k` and `truncation`;
 *  - one retry on a timeout, a 429 or a 5xx, none on a 400; an answer that skips, repeats or invents a document is
 *    refused (the host's stage then keeps the order it had);
 *  - TestReranker: oracle, seeded noise, identity, `down`.
 */
import { describe, expect, it } from 'vitest';
import {
  CohereCompatibleReranker,
  FireworksReranker,
  RerankError,
  TestReranker,
  VoyageReranker,
  FIREWORKS_RERANK_MODEL,
} from '@cuckcode/memory';

interface Sent {
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly auth: string | null;
}

/** A fetch that records each request and answers with `answer(body, n)` (n: the request's number, from 0). */
function stub(answer: (body: Record<string, unknown>, n: number) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
    const headers = new Headers(init?.headers);
    sent.push({ url, body, auth: headers.get('authorization') });
    return answer(body, sent.length - 1);
  }) as typeof fetch;
  return { fn, sent };
}

/** Fireworks' answer for a body: each document scored by its number in the text (doc-7 → 7), best first. */
function fireworksAnswer(body: Record<string, unknown>): Response {
  const docs = body['documents'] as string[];
  const data = docs
    .map((doc, index) => ({ index, relevance_score: Number(/doc-(\d+)/.exec(doc)?.[1] ?? 0) / 1000 }))
    .sort((a, b) => b.relevance_score - a.relevance_score);
  return Response.json({
    object: 'list',
    model: body['model'],
    data,
    usage: { prompt_tokens: docs.length * 10, total_tokens: docs.length * 10 },
  });
}

const docs = (n: number) => Array.from({ length: n }, (_, i) => `doc-${String(i)} passage text`);

describe('FireworksReranker', () => {
  it('sends only the declared fields, with the instruction in `task`, and reads `data[]`', async () => {
    const { fn, sent } = stub(fireworksAnswer);
    const reranker = new FireworksReranker({ apiKey: 'fw-test-key-000000', fetch: fn });
    const out = await reranker.rerank({ query: 'q', documents: docs(5), instruction: 'rank code' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.fireworks.ai/inference/v1/rerank');
    expect(sent[0]?.auth).toBe('Bearer fw-test-key-000000');
    expect(Object.keys(sent[0]?.body ?? {}).sort()).toEqual(
      ['documents', 'model', 'query', 'return_documents', 'task', 'top_n'].sort(),
    );
    expect(sent[0]?.body).toMatchObject({ model: FIREWORKS_RERANK_MODEL, return_documents: false, task: 'rank code' });
    expect(out.results.map((r) => r.index)).toEqual([4, 3, 2, 1, 0]);
    expect(out.usage).toEqual({ inputTokens: 50 });
    expect(reranker.id).toBe(`fireworks:${FIREWORKS_RERANK_MODEL}`);
    expect(reranker.vendor).toBe('fireworks');
  });

  it('no instruction: no `task` field at all', async () => {
    const { fn, sent } = stub(fireworksAnswer);
    await new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn }).rerank({ query: 'q', documents: docs(2) });
    expect(sent[0]?.body).not.toHaveProperty('task');
  });

  it('batches at 50, offsets the indexes, merges best first, sums the tokens, honours topN', async () => {
    const { fn, sent } = stub(fireworksAnswer);
    const reranker = new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn });
    const out = await reranker.rerank({ query: 'q', documents: docs(120), topN: 5 });
    expect(sent.map((s) => (s.body['documents'] as string[]).length)).toEqual([50, 50, 20]);
    expect(out.results.map((r) => r.index)).toEqual([119, 118, 117, 116, 115]);
    expect(out.usage).toEqual({ inputTokens: 1200 });
  });

  it('cuts each document to maxDocChars before it is sent', async () => {
    const { fn, sent } = stub(fireworksAnswer);
    await new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn, maxDocChars: 10 }).rerank({
      query: 'q',
      documents: ['doc-1 ' + 'x'.repeat(100)],
    });
    expect((sent[0]?.body['documents'] as string[])[0]).toHaveLength(10);
  });

  it('retries a 429 or a 5xx once, never a 400', async () => {
    for (const status of [429, 503]) {
      const { fn, sent } = stub((body, n) => (n === 0 ? new Response('busy', { status }) : fireworksAnswer(body)));
      const out = await new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn, retryDelayMs: () => 0 }).rerank({
        query: 'q',
        documents: docs(3),
      });
      expect(sent).toHaveLength(2);
      expect(out.results).toHaveLength(3);
    }
    const { fn, sent } = stub(() => new Response('bad', { status: 400 }));
    await expect(
      new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn, retryDelayMs: () => 0 }).rerank({
        query: 'q',
        documents: docs(3),
      }),
    ).rejects.toMatchObject({ kind: 'http', status: 400 });
    expect(sent).toHaveLength(1);
  });

  it('a timeout is retried once, then refused as a timeout', async () => {
    let calls = 0;
    const hang = ((_url: string, init?: RequestInit) => {
      calls += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'TimeoutError'));
        });
      });
    }) as typeof fetch;
    await expect(
      new FireworksReranker({ apiKey: 'k-0000000000', fetch: hang, timeoutMs: 20, retryDelayMs: () => 0 }).rerank({
        query: 'q',
        documents: docs(2),
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(calls).toBe(2);
  });

  it('refuses an answer that skips, repeats or invents a document, or has no `data`', async () => {
    const answers: unknown[] = [
      { data: [{ index: 0, relevance_score: 0.9 }] },
      {
        data: [
          { index: 0, relevance_score: 0.9 },
          { index: 0, relevance_score: 0.8 },
        ],
      },
      {
        data: [
          { index: 0, relevance_score: 0.9 },
          { index: 7, relevance_score: 0.8 },
        ],
      },
      {
        data: [
          { index: 0, relevance_score: 'high' },
          { index: 1, relevance_score: 0.1 },
        ],
      },
      {
        results: [
          { index: 0, relevance_score: 0.9 },
          { index: 1, relevance_score: 0.8 },
        ],
      },
    ];
    for (const answer of answers) {
      const { fn } = stub(() => Response.json(answer));
      const error = await new FireworksReranker({ apiKey: 'k-0000000000', fetch: fn })
        .rerank({ query: 'q', documents: docs(2) })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RerankError);
    }
  });

  it('an empty key refuses to construct', () => {
    expect(() => new FireworksReranker({ apiKey: '  ' })).toThrow();
  });
});

describe('CohereCompatibleReranker and VoyageReranker', () => {
  it('Cohere-compatible reads `results[]` and sends `top_n`', async () => {
    const { fn, sent } = stub((body) =>
      Response.json({
        results: (body['documents'] as string[]).map((_, index) => ({ index, relevance_score: index / 10 })).reverse(),
        meta: { tokens: { input_tokens: 33 } },
      }),
    );
    const reranker = new CohereCompatibleReranker({ apiKey: 'k-0000000000', fetch: fn, baseUrl: 'http://vllm/v1/' });
    const out = await reranker.rerank({ query: 'q', documents: docs(3), instruction: 'ignored' });
    expect(sent[0]?.url).toBe('http://vllm/v1/rerank');
    expect(Object.keys(sent[0]?.body ?? {}).sort()).toEqual(['documents', 'model', 'query', 'top_n']);
    expect(out.results.map((r) => r.index)).toEqual([2, 1, 0]);
    expect(out.usage).toEqual({ inputTokens: 33 });
  });

  it('Voyage reads `data[]` and sends `top_k` and `truncation`', async () => {
    const { fn, sent } = stub((body) =>
      Response.json({
        object: 'list',
        data: (body['documents'] as string[]).map((_, index) => ({ index, relevance_score: index })),
        usage: { total_tokens: 12 },
      }),
    );
    const out = await new VoyageReranker({ apiKey: 'k-0000000000', fetch: fn }).rerank({
      query: 'q',
      documents: docs(2),
    });
    expect(sent[0]?.url).toBe('https://api.voyageai.com/v1/rerank');
    expect(sent[0]?.body).toMatchObject({ model: 'rerank-2.5', top_k: 2, truncation: true });
    expect(out.results.map((r) => r.index)).toEqual([1, 0]);
    expect(out.usage).toEqual({ inputTokens: 12 });
  });
});

describe('TestReranker', () => {
  it('oracle, noise (seeded, the same twice), identity, and down', async () => {
    const oracle = new TestReranker({ mode: 'oracle', score: (_q, d) => (d.includes('gold') ? 1 : 0) });
    expect((await oracle.rerank({ query: 'q', documents: ['a', 'b gold', 'c'] })).results[0]?.index).toBe(1);
    const noise = new TestReranker({ mode: 'noise', seed: 7 });
    const first = await noise.rerank({ query: 'q', documents: docs(10) });
    const second = await noise.rerank({ query: 'q', documents: docs(10) });
    expect(first.results).toEqual(second.results);
    const identity = new TestReranker({ mode: 'identity' });
    expect((await identity.rerank({ query: 'q', documents: docs(4) })).results.map((r) => r.index)).toEqual([
      0, 1, 2, 3,
    ]);
    identity.down = true;
    await expect(identity.rerank({ query: 'q', documents: docs(1) })).rejects.toBeInstanceOf(RerankError);
  });
});
