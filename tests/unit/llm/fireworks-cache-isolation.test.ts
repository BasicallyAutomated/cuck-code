/**
 * Fireworks' shared prompt cache returned OTHER requests' text (measured in AutoHUB, 2026-11-22), so every Fireworks
 * call carries a fresh `prompt_cache_isolation_key` (2026-11-25: check Cuck Code has the same fix).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireworksProvider } from '../../../server/core/llm/providers/fireworks.ts';
import { isolatesPromptCache, openAiProvider } from '../../../server/core/llm/providers/openai.ts';

const bodies: Record<string, unknown>[] = [];

function stubFetch() {
  vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body) as Record<string, unknown>);
    const sse = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    return Promise.resolve(new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  });
}

async function drain(provider: ReturnType<typeof openAiProvider>) {
  const request = {
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    maxOutputTokens: 8,
    signal: new AbortController().signal,
  };

  for await (const _event of provider.stream(request as never)) {
    /* consume */
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  bodies.length = 0;
});

describe('Fireworks never answers from its shared prompt cache', () => {
  it('sends a new isolation key on every call', async () => {
    stubFetch();
    const provider = fireworksProvider('https://api.fireworks.ai/inference/v1', 'k');
    await drain(provider);
    await drain(provider);
    const [a, b] = bodies.map((body) => body['prompt_cache_isolation_key']);
    expect(typeof a).toBe('string');
    expect(typeof b).toBe('string');
    expect(a).not.toBe(b);
  });

  it('an OpenAI-compatible account pointed at Fireworks is isolated too', () => {
    expect(isolatesPromptCache({}, 'https://api.fireworks.ai/inference/v1')).toBe(true);
  });

  it('negative control: OpenAI and a local server send no isolation key', async () => {
    stubFetch();
    await drain(openAiProvider({ id: 'local', baseUrl: 'http://10.20.12.141:8091/v1', tokenField: 'max_tokens' }));
    expect(bodies[0]).not.toHaveProperty('prompt_cache_isolation_key');
    expect(isolatesPromptCache({}, 'https://api.openai.com/v1')).toBe(false);
  });
});
