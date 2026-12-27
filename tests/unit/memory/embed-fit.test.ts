/**
 * An input longer than the embedding model takes (packages/memory/src/embed-fit.ts): the server's limit is read from
 * its refusal (llama.cpp, OpenAI, TEI), every input too long is cut to fit and the request asked again, the next
 * request is cut at once, and the error names what the server said. Negative controls: a 400 that is not about length
 * cuts nothing and fails with its words; short inputs are sent as they were.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ApiEmbedder } from '../../../packages/memory/src/embed.ts';
import { contextLimitOf, fitText, forgetLearnedChars } from '../../../packages/memory/src/embed-fit.ts';

afterEach(forgetLearnedChars);

describe('reading a too-long refusal', () => {
  it('reads llama.cpp, OpenAI and TEI; anything else is not one', () => {
    expect(
      contextLimitOf(
        '{"error":{"code":400,"message":"request (9002 tokens) exceeds the available context size (2048 tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":9002,"n_ctx":2048}}',
      ),
    ).toEqual({ limit: 2048, sent: 9002 });
    expect(contextLimitOf('request (9002 tokens) exceeds the available context size (2048 tokens)')).toEqual({
      limit: 2048,
      sent: 9002,
    });
    expect(
      contextLimitOf("This model's maximum context length is 8192 tokens, however you requested 9000 tokens."),
    ).toEqual({ limit: 8192, sent: 9000 });
    expect(contextLimitOf('Input validation error: `inputs` must have less than 512 tokens. Given: 600')).toEqual({
      limit: 512,
      sent: 600,
    });
    expect(contextLimitOf('{"error":{"message":"dimensions is not supported by this model"}}')).toBeNull();
  });

  it('cuts at a line or word end near the limit', () => {
    expect(fitText('short', 10)).toBe('short');
    expect(fitText('first line\nsecond line here', 20)).toBe('first line\nsecond');
    expect(fitText('x'.repeat(30), 12)).toBe('x'.repeat(12));
  });
});

/** A stand-in llama.cpp: one token per 4 characters, `ctx` tokens per input at most. */
function server(ctx: number) {
  const sent: string[][] = [];
  const fetch = ((_url: string, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as { input: string[] };
    sent.push(body.input);
    const longest = Math.max(...body.input.map((text) => Math.ceil(text.length / 4)));
    if (longest > ctx)
      return Promise.resolve(
        Response.json(
          {
            error: {
              code: 400,
              message: `request (${String(longest)} tokens) exceeds the available context size (${String(ctx)} tokens)`,
              type: 'exceed_context_size_error',
              n_prompt_tokens: longest,
              n_ctx: ctx,
            },
          },
          { status: 400 },
        ),
      );
    return Promise.resolve(Response.json({ data: body.input.map((_text, index) => ({ index, embedding: [1, 2] })) }));
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

const embedderOn = (fetch: typeof globalThis.fetch) =>
  new ApiEmbedder({ baseUrl: 'http://stand-in/v1', apiKey: 'k', model: 'm', dimensions: 2, fetch });

describe('the API embedder with a passage too long for its model', () => {
  it('cuts it to fit and asks again: every input gets its vector; the next request is cut at once', async () => {
    const stub = server(100);
    const embedder = embedderOn(stub.fetch);
    const long = 'word '.repeat(300); // 1,500 characters: 375 tokens of a 100-token model
    expect(await embedder.embed(['short one', long, 'another'])).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
    const last = stub.sent.at(-1) ?? [];
    expect(last[0]).toBe('short one');
    expect(last[2]).toBe('another');
    expect((last[1] ?? '').length).toBeLessThanOrEqual(400);
    expect(long.startsWith(last[1] ?? '?')).toBe(true);
    // Learned: the next long input is cut before it is sent, in one request.
    const before = stub.sent.length;
    await embedder.embed([long]);
    expect(stub.sent.length - before).toBe(1);
  });

  it('a 400 that is not about length cuts nothing and fails with what the server said', async () => {
    const sent: string[][] = [];
    const embedder = embedderOn(((_url: string, init?: RequestInit) => {
      sent.push((JSON.parse(init?.body as string) as { input: string[] }).input);
      return Promise.resolve(Response.json({ error: { message: 'model "m" not found' } }, { status: 400 }));
    }) as typeof globalThis.fetch);
    const long = 'word '.repeat(300);
    await expect(embedder.embed([long])).rejects.toThrow('embedding request failed: 400: model "m" not found');
    expect(sent.every((input) => input[0] === long)).toBe(true);
  });
});
