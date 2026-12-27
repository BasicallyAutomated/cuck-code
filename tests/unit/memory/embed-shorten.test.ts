/**
 * A server that ignores `dimensions` (llama.cpp behind the GPU fleet answered qwen3-embedding-8b's full 4096 when 768
 * was asked, and every memory and knowledge embed failed "wrong dimensions", 2026-12-13): the vector is cut to the
 * size asked and normalised again (Matryoshka). Negative control: a vector SHORTER than asked is still refused.
 */
import { describe, expect, it } from 'vitest';
import { ApiEmbedder, shortened } from '../../../packages/memory/src/embed.ts';

function server(size: number) {
  return ((_url: string, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as { input: string[] };
    return Promise.resolve(
      Response.json({
        data: body.input.map((_text, index) => ({
          index,
          embedding: Array.from({ length: size }, (_v, i) => Math.sin(i + index + 1)),
        })),
      }),
    );
  }) as typeof fetch;
}

const embedder = (size: number) =>
  new ApiEmbedder({
    baseUrl: 'http://fleet/llm/v1',
    apiKey: 'k',
    model: 'qwen3-embedding-8b',
    dimensions: 768,
    fetch: server(size),
  });

describe('a server that answers the full size', () => {
  it('cuts each vector to the size asked, at unit length', async () => {
    const vectors = await embedder(4096).embed(['one', 'two']);
    expect(vectors).toHaveLength(2);
    for (const vector of vectors) {
      expect(vector).toHaveLength(768);
      expect(Math.hypot(...vector)).toBeCloseTo(1, 9);
    }
    // The direction is the first 768 values' own: proportional to what the server sent.
    const ratio = vectors[0]![10]! / Math.sin(11);
    expect(vectors[0]![500]! / Math.sin(501)).toBeCloseTo(ratio, 9);
  });

  it('keeps an exact-size vector as it came, and still refuses a shorter one', async () => {
    const exact = await embedder(768).embed(['one']);
    expect(exact[0]![3]).toBe(Math.sin(4));
    await expect(embedder(512).embed(['one'])).rejects.toThrow('embedding has the wrong dimensions');
  });
});

describe('shortened (every input)', () => {
  it('has the size asked, unit length unless all zero, and keeps the order of the first values', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const length = 1 + ((seed * 37) % 300);
      const size = 1 + ((seed * 11) % length);
      const vector = Array.from({ length }, (_v, i) => Math.sin(seed * 7.3 + i * 1.7) * (seed % 5));
      const out = shortened(vector, size);
      expect(out).toHaveLength(size);
      const zero = vector.slice(0, size).every((v) => v === 0);
      if (zero) expect(out.every((v) => v === 0)).toBe(true);
      else {
        expect(Math.hypot(...out)).toBeCloseTo(1, 9);
        for (let i = 1; i < size; i += 1)
          expect(Math.sign(out[i]! - out[i - 1]!)).toBe(Math.sign(vector[i]! - vector[i - 1]!));
      }
    }
  });
});
