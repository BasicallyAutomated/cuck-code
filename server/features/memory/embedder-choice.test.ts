/**
 * Vector recall with nothing more to set (shakeout item 7: no embedder, full-text only, and MEMORY_EMBEDDINGS_* were
 * documented nowhere). A vendor key that chats can also embed: OpenAI's, else Fireworks'; only against the vendor's
 * own API. The request asks for the store's 768 dimensions (the API answered its full size before, and every vector
 * was refused).
 */
import { describe, expect, it } from 'vitest';
import { ApiEmbedder } from '@cuckcode/memory';
import { embedderChoice, embedderFromEnv } from './engine.ts';

const env = (vars: Record<string, string>): NodeJS.ProcessEnv => ({ MEMORY_EMBEDDINGS_INFER: '1', ...vars });

describe('the embedder the environment gives', () => {
  it('MEMORY_EMBEDDINGS_* first, then the OpenAI key, then the Fireworks key, else none', () => {
    expect(
      embedderChoice(env({ MEMORY_EMBEDDINGS_URL: 'http://e/v1', MEMORY_EMBEDDINGS_KEY: 'k', FIREWORKS_API_KEY: 'f' })),
    ).toMatchObject({
      source: 'MEMORY_EMBEDDINGS_URL',
      baseUrl: 'http://e/v1',
    });
    expect(embedderChoice(env({ OPENAI_API_KEY: 'o', FIREWORKS_API_KEY: 'f' }))).toMatchObject({
      source: 'OPENAI_API_KEY',
      model: 'text-embedding-3-small',
    });
    expect(embedderChoice(env({ FIREWORKS_API_KEY: 'f' }))).toMatchObject({
      source: 'FIREWORKS_API_KEY',
      baseUrl: 'https://api.fireworks.ai/inference/v1',
      model: 'accounts/fireworks/models/qwen3-embedding-8b',
    });
    expect(embedderFromEnv(env({ FIREWORKS_API_KEY: 'f' }))?.dimensions).toBe(768);
    expect(embedderFromEnv(env({}))).toBeNull();
  });

  it('a key pointed at another base, or a test process, infers nothing (the negative controls)', () => {
    expect(embedderChoice(env({ OPENAI_API_KEY: 'o', OPENAI_BASE_URL: 'http://127.0.0.1:9/v1' })).source).toBe('none');
    expect(embedderChoice(env({ FIREWORKS_API_KEY: 'f', FIREWORKS_BASE_URL: 'http://127.0.0.1:9/v1' })).source).toBe(
      'none',
    );
    expect(embedderChoice({ NODE_ENV: 'test', FIREWORKS_API_KEY: 'f' }).source).toBe('none');
  });

  it('asks the API for the dimensions the store keeps', async () => {
    let sent: Record<string, unknown> = {};
    const fetchFn = ((_url: string, init?: RequestInit) => {
      sent = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      return Promise.resolve(Response.json({ data: [{ index: 0, embedding: new Array<number>(768).fill(0.01) }] }));
    }) as typeof fetch;
    const embedder = new ApiEmbedder({
      baseUrl: 'http://e/v1',
      apiKey: 'k',
      model: 'm',
      dimensions: 768,
      fetch: fetchFn,
    });
    const [vector] = await embedder.embed(['hello']);
    expect(sent).toMatchObject({ model: 'm', input: ['hello'], dimensions: 768 });
    expect(vector).toHaveLength(768);
  });
});
