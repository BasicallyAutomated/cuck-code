import { describe, expect, it } from 'vitest';
import { ApiEmbedder, EmbeddingHttpError, retryAfterMs } from '../../../packages/memory/src/embed.ts';

const ok = (): Response => Response.json({ data: [{ index: 0, embedding: [1, 2] }] });
const busy = (retryAfter?: string): Response =>
  new Response('slow down', {
    status: 429,
    ...(retryAfter === undefined ? {} : { headers: { 'retry-after': retryAfter } }),
  });

const make = (answers: (() => Response)[], waits: number[], extra: { maxRetries?: number } = {}) => {
  let inFlight = 0;
  let peak = 0;
  const embedder = new ApiEmbedder({
    baseUrl: 'http://stand-in/v1',
    apiKey: 'k',
    model: 'm',
    dimensions: 2,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    fetch: async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return (answers.shift() ?? ok)();
    },
    ...extra,
  });
  return { embedder, peak: () => peak };
};

describe('the API embedder under a busy key', () => {
  it('waits Retry-After, then backs off exponentially, and succeeds', async () => {
    const waits: number[] = [];
    const { embedder } = make([() => busy('3'), () => busy(), () => busy(), ok], waits);
    expect(await embedder.embed(['a'])).toEqual([[1, 2]]);
    expect(waits).toEqual([3000, 2000, 4000]);
  });
  it('gives up after the retries with the 429', async () => {
    const waits: number[] = [];
    const { embedder } = make(
      Array.from({ length: 9 }, () => () => busy('1')),
      waits,
      { maxRetries: 2 },
    );
    await expect(embedder.embed(['a'])).rejects.toMatchObject({ status: 429 } satisfies Partial<EmbeddingHttpError>);
    expect(waits).toHaveLength(2);
  });
  it('sends one request at a time per account', async () => {
    const { embedder, peak } = make([], []);
    await Promise.all([embedder.embed(['a']), embedder.embed(['b']), embedder.embed(['c'])]);
    expect(peak()).toBe(1);
  });
  it('reads Retry-After as seconds or a date', () => {
    expect(retryAfterMs('7')).toBe(7000);
    expect(retryAfterMs('Wed, 21 Oct 2026 07:28:10 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT'))).toBe(10_000);
    expect(retryAfterMs(null)).toBeNull();
  });
});
