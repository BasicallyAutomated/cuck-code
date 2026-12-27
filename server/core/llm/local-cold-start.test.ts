/**
 * A model server of the person's own (the buildbox llama.cpp gateway, docs/backend/README.md § Models) that is starting its
 * model: the OpenAI-compatible adapter waits for it, says so once, and answers; it fails only after its window. Also
 * which base URLs count as the person's own, and what an account on one sends. A local stand-in, no network.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkBaseUrl } from '../../features/accounts/service.ts';
import { Secret } from '../secrets/index.ts';
import { providerForAccount } from './account-provider.ts';
import { openAiProvider } from './providers/openai.ts';
import { isSelfHostedBase } from './self-hosted.ts';
import { ProviderError, type ModelEvent, type ModelProvider, type ModelRequest } from './types.ts';

interface Answer {
  readonly status: number;
  readonly body: string;
  readonly headers?: Record<string, string>;
}

let server: Server;
let base = '';
let script: Answer[] = [];
let seen: { headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];

const LOADING: Answer = {
  status: 503,
  body: '{"error":{"type":"model_loading","message":"Qwen3.8 27B is starting on buildbox","code":503}}',
  headers: { 'retry-after': '1' },
};
const LLAMA_LOADING: Answer = {
  status: 503,
  body: '{"error":{"message":"Loading model","type":"unavailable_error","code":503}}',
};
const BUSY: Answer = {
  status: 503,
  body: '{"error":{"type":"model_busy","message":"Inkling 2 Mini is answering","code":503}}',
  headers: { 'retry-after': '1' },
};
const ANSWER: Answer = {
  status: 200,
  headers: { 'content-type': 'text/event-stream' },
  body: [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'clock', arguments: '{}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    '[DONE]',
  ]
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
    .join(''),
};

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      seen.push({ headers: request.headers, body: JSON.parse(raw || '{}') as Record<string, unknown> });
      const next = script.shift() ?? ANSWER;
      response.writeHead(next.status, { 'content-type': 'application/json', ...next.headers });
      response.end(next.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  script = [];
  seen = [];
});

const request = (): ModelRequest => ({
  model: 'qwen3.8-27b',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'What time is it?' }] }],
  maxOutputTokens: 64,
  tools: [{ name: 'clock', description: 'The time.', inputSchema: { type: 'object', properties: {} } }],
  signal: new AbortController().signal,
});
async function collectFrom(provider: ModelProvider, sent: ModelRequest): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const event of provider.stream(sent)) events.push(event);
  return events;
}
const collect = (provider: ModelProvider): Promise<ModelEvent[]> => collectFrom(provider, request());
const local = (waitMs?: number) =>
  openAiProvider({
    id: 'openai',
    baseUrl: base,
    apiKey: 'k',
    tokenField: 'max_tokens',
    coldStart: waitMs === undefined ? {} : { waitMs },
  });

describe('a local model that is starting', () => {
  it('waits through the gateway’s 503 model_loading, says so ONCE, then answers with the tool call', async () => {
    script = [LOADING, LOADING];
    const events = await collect(local());
    expect(events.filter((event) => event.type === 'status')).toEqual([{ type: 'status', status: 'model-starting' }]);
    expect(events[0]).toEqual({ type: 'status', status: 'model-starting' });
    expect(events).toContainEqual({ type: 'tool_call', id: 'c1', name: 'clock', input: '{}' });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool_calls' });
    expect(seen).toHaveLength(3);
    // It asks the gateway not to hold the request, so it can say "starting" while the model loads.
    expect(seen.every((call) => call.headers['x-local-model-wait'] === '0')).toBe(true);
  });

  it('reads llama.cpp’s own "Loading model" the same way', async () => {
    script = [LLAMA_LOADING];
    const events = await collect(local());
    expect(events[0]).toEqual({ type: 'status', status: 'model-starting' });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool_calls' });
  });

  it('says "busy" while the other model finishes, then "starting" when the switch begins', async () => {
    script = [BUSY, LOADING];
    const events = await collect(local());
    expect(events.filter((event) => event.type === 'status').map((event) => event.status)).toEqual([
      'model-busy',
      'model-starting',
    ]);
  });

  it('fails as a retryable outage only after its window, saying the model is still starting', async () => {
    script = [LOADING, LOADING, LOADING, LOADING];
    const failure = await collect(local(1500)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).failure).toBe('unavailable');
    expect((failure as ProviderError).retryable).toBe(true);
    expect((failure as ProviderError).message).toContain('still starting');
  });

  it('a refusal that is not a wait fails at once (no retry)', async () => {
    script = [{ status: 401, body: '{"error":{"type":"unauthorized","message":"wrong key"}}' }];
    const failure = await collect(local()).catch((error: unknown) => error);
    expect((failure as ProviderError).failure).toBe('refused');
    expect(seen).toHaveLength(1);
  });

  it('a model started by hand on the machine (the gateway’s model_reserved) fails at once, with its reason', async () => {
    script = [
      {
        status: 503,
        body: '{"error":{"type":"model_reserved","message":"Qwen3.8 27B was started by hand on buildbox","code":503}}',
        headers: { 'retry-after': '60' },
      },
    ];
    const failure = await collect(local()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).message).toContain('started by hand');
    expect(seen).toHaveLength(1);
  });

  it('negative control: without coldStart the first 503 is a failure and nothing is retried', async () => {
    script = [LOADING];
    const plain = openAiProvider({ id: 'openai', baseUrl: base, apiKey: 'k', tokenField: 'max_tokens' });
    const failure = await collect(plain).catch((error: unknown) => error);
    expect((failure as ProviderError).failure).toBe('unavailable');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers['x-local-model-wait']).toBeUndefined();
  });
});

describe('a server of the person’s own', () => {
  it('is a loopback or private-network address, never a host name or a public address', () => {
    for (const own of [
      'http://127.0.0.1:8080/v1',
      'http://10.20.12.141:8091/v1',
      'http://10.0.0.5/v1',
      'http://172.20.1.1/v1',
      'http://100.101.1.2/v1',
      'http://localhost:1234/v1',
      'http://[::1]:8080/v1',
      'http://[fd12::1]/v1',
    ])
      expect(isSelfHostedBase(own), own).toBe(true);
    for (const other of [
      'https://api.openai.com/v1',
      'http://8.8.8.8/v1',
      'http://172.32.0.1/v1',
      'http://10.20.1.300/v1',
      'http://buildbox.lan/v1',
      'http://10.20.12.141.example.com/v1',
      'not a url',
    ])
      expect(isSelfHostedBase(other), other).toBe(false);
  });

  it('may be saved as an OpenAI-compatible account over http; a public http base still may not', () => {
    expect(checkBaseUrl('openai-compatible', 'http://10.20.12.141:8091/v1/')).toBe('http://10.20.12.141:8091/v1');
    expect(() => checkBaseUrl('openai-compatible', 'http://api.example.com/v1')).toThrow(/https/);
    expect(() => checkBaseUrl('anthropic', 'http://10.20.12.141:8091')).toThrow(/https/);
    expect(() => checkBaseUrl('fireworks', 'http://127.0.0.1:8091')).toThrow(/https/);
  });

  it('an OpenAI-compatible account on it sends max_tokens and waits for a cold start; on OpenAI it does not', async () => {
    const own = providerForAccount({ vendor: 'openai-compatible', secret: new Secret('k'), baseUrl: base });
    script = [LOADING];
    const events = await collect(own as ModelProvider);
    expect(events[0]).toEqual({ type: 'status', status: 'model-starting' });
    expect(seen[1]?.body['max_tokens']).toBe(64);
    expect(seen[1]?.body['max_completion_tokens']).toBeUndefined();
  });
});

// HW §4 (the Sample site review): a cold first call to the buildbox gateway took 30 s, the same question again 14 s.
// A server of the person's own is asked to reuse its KV cache for the unchanged prefix, and that prefix is the same
// bytes from one call to the next.
describe('llama.cpp prompt caching', () => {
  it('a server of the person’s own is sent cache_prompt: true; a vendor is not (negative control)', async () => {
    await collect(local());
    expect(seen[0]?.body['cache_prompt']).toBe(true);
    seen = [];
    await collect(openAiProvider({ id: 'openai', baseUrl: base, apiKey: 'k', tokenField: 'max_completion_tokens' }));
    expect(seen[0]?.body['cache_prompt']).toBeUndefined();
  });

  it('two calls with the same system prompt and tools send a byte-identical prefix up to the new message', async () => {
    const at = (text: string): ModelRequest => ({
      ...request(),
      system: 'You are the coding agent.\n\nEnvironment: …',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'What time is it?' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Checking.' }] },
        { role: 'user', content: [{ type: 'text', text }] },
      ],
    });
    for (const text of ['first', 'second']) await collectFrom(local(), at(text));
    const [one, two] = seen.map((call) =>
      JSON.stringify({ tools: call.body['tools'], messages: call.body['messages'] }),
    );
    const shared = (a: string, b: string): number => {
      let index = 0;
      while (index < a.length && a[index] === b[index]) index += 1;
      return index;
    };
    expect(one).toBeDefined();
    expect(two).toBeDefined();
    // Everything before the newest message's text is the same bytes.
    expect(shared(one ?? '', two ?? '')).toBe((one ?? '').indexOf('"first"') + 1);
    expect(seen.every((call) => call.body['cache_prompt'] === true)).toBe(true);
  });
});

describe("a helper on a server of the person's own keeps its own cache slot (x-cuck-role)", () => {
  it("a reviewer and a summary say their role; the agent and a vendor's API send none", async () => {
    const answered = () => ({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    });
    const roles: (string | undefined)[] = ['reviewer', 'summariser', 'fast', 'coder', undefined];
    script = roles.map(answered);
    for (const role of roles) await collectFrom(local(), { ...request(), ...(role === undefined ? {} : { role }) });
    expect(seen.map((call) => call.headers['x-cuck-role'])).toEqual([
      'reviewer',
      'summary',
      'supervisor',
      undefined,
      undefined,
    ]);
    seen = [];
    script = [answered()];
    const vendor = openAiProvider({ id: 'openai', baseUrl: base, apiKey: 'k', tokenField: 'max_tokens' });
    await collectFrom(vendor, { ...request(), role: 'reviewer' });
    expect(seen[0]?.headers['x-cuck-role']).toBeUndefined();
  });
});
