/**
 * Each adapter against a local stand-in for its vendor (a canned stream, split at awkward byte boundaries), and the
 * gateway's fallback chain. No network, no keys.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.ts';
import { createGateway } from './gateway.ts';
import { anthropicProvider } from './providers/anthropic.ts';
import { fakeProvider } from './providers/fake.ts';
import { googleProvider } from './providers/google.ts';
import { ollamaProvider } from './providers/ollama.ts';
import { openAiProvider } from './providers/openai.ts';
import { ProviderError, type ModelEvent, type ModelProvider, type ModelRequest } from './types.ts';

interface Seen {
  url: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

let server: Server;
let base = '';
let seen: Seen | undefined;
let answer: { status: number; type: string; chunks: string[] } = { status: 200, type: 'text/plain', chunks: [] };

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      seen = {
        url: request.url ?? '',
        headers: request.headers,
        body: JSON.parse(raw || '{}') as Record<string, unknown>,
      };
      response.writeHead(answer.status, { 'content-type': answer.type });
      // One byte-awkward write per chunk: the readers must not care where the boundaries fall.
      for (const chunk of answer.chunks) response.write(chunk);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function sse(events: readonly unknown[], { crlf = false } = {}): string[] {
  const nl = crlf ? '\r\n' : '\n';
  const text = events
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}${nl}${nl}`)
    .join('');
  // Split every 7 characters, so lines and CRLFs straddle writes.
  return text.match(/[\s\S]{1,7}/g) ?? [];
}

const request = (overrides: Partial<ModelRequest> = {}): ModelRequest => ({
  model: 'm',
  system: 'Be brief.',
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Hi' },
        { type: 'image', mimeType: 'image/png', data: 'AAAA' },
      ],
    },
  ],
  maxOutputTokens: 100,
  signal: new AbortController().signal,
  ...overrides,
});

async function collect(provider: ModelProvider, req = request()): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const event of provider.stream(req)) events.push(event);
  return events;
}

describe('openai (and compatible servers)', () => {
  it('streams text, reasoning, tool calls and usage', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse(
        [
          { choices: [{ delta: { reasoning_content: 'hmm' } }] },
          { choices: [{ delta: { content: 'Hel' } }] },
          { choices: [{ delta: { content: 'lo' } }] },
          {
            choices: [
              { delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'get', arguments: '{"a"' } }] } },
            ],
          },
          {
            choices: [
              { delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }, finish_reason: 'tool_calls' },
            ],
          },
          { choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } },
          '[DONE]',
        ],
        { crlf: true },
      ),
    };
    const events = await collect(
      openAiProvider({ id: 'local', baseUrl: `${base}/v1/`, apiKey: 'k', tokenField: 'max_tokens' }),
    );
    expect(events).toEqual([
      { type: 'thinking', text: 'hmm' },
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
      // The call as it is written (a watcher says "Writing …"), then whole.
      { type: 'tool_call.delta', index: 0, id: 'c1', name: 'get', args: '{"a"' },
      { type: 'tool_call.delta', index: 0, id: 'c1', name: 'get', args: '{"a":1}' },
      { type: 'usage', inputTokens: 5, outputTokens: 3 },
      { type: 'tool_call', id: 'c1', name: 'get', input: '{"a":1}' },
      { type: 'done', reason: 'tool_calls' },
    ]);
    expect(seen?.url).toBe('/v1/chat/completions');
    expect(seen?.headers.authorization).toBe('Bearer k');
    expect(seen?.body).toMatchObject({ model: 'm', stream: true, max_tokens: 100 });
    expect((seen?.body['messages'] as unknown[])[0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(JSON.stringify(seen?.body['messages'])).toContain('data:image/png;base64,AAAA');
  });

  it('splits the cached part out of prompt_tokens (the review of 2026-11-25: each part priced at its own rate)', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse([
        { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
        {
          choices: [],
          usage: { prompt_tokens: 48_000, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 45_000 } },
        },
        '[DONE]',
      ]),
    };
    const events = await collect(
      openAiProvider({ id: 'fireworks', baseUrl: base, apiKey: 'k', tokenField: 'max_tokens' }),
    );
    expect(events).toContainEqual({ type: 'usage', inputTokens: 3_000, outputTokens: 30, cacheReadTokens: 45_000 });
  });

  it('maps HTTP failures to provider failures', async () => {
    for (const [status, failure, retryable] of [
      [429, 'rate_limited', true],
      [401, 'refused', false],
      [503, 'unavailable', true],
      [400, 'bad_request', false],
    ] as const) {
      answer = { status, type: 'application/json', chunks: ['{"error":{}}'] };
      const error = await collect(
        openAiProvider({ id: 'openai', baseUrl: base, tokenField: 'max_completion_tokens' }),
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ failure, retryable });
    }
  });

  it('turns a refused connection into unavailable', async () => {
    const error = await collect(
      openAiProvider({ id: 'local', baseUrl: 'http://127.0.0.1:1', tokenField: 'max_tokens' }),
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ failure: 'unavailable', retryable: true });
  });
});

describe('anthropic', () => {
  it('reads the cache reads and writes beside the fresh input (review 2026-11-25)', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse([
        {
          type: 'message_start',
          message: {
            usage: {
              input_tokens: 18,
              output_tokens: 1,
              cache_read_input_tokens: 40_210,
              cache_creation_input_tokens: 5_321,
            },
          },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
        { type: 'message_stop' },
      ]),
    };
    const events = await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }));
    expect(events).toContainEqual({
      type: 'usage',
      inputTokens: 18,
      outputTokens: 7,
      cacheReadTokens: 40_210,
      cacheWriteTokens: 5_321,
    });
  });

  it('streams thinking, text, tool use and usage', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse([
        { type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'plan' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hi there' } },
        { type: 'content_block_stop', index: 1 },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 't1', name: 'look' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"q":' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"x"}' } },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
        { type: 'message_stop' },
      ]),
    };
    const events = await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }));
    expect(events).toEqual([
      { type: 'thinking', text: 'plan' },
      { type: 'text', text: 'Hi there' },
      // The call as it is written (a watcher says "Writing …"), then whole.
      { type: 'tool_call.delta', index: 2, id: 't1', name: 'look', args: '' },
      { type: 'tool_call.delta', index: 2, id: 't1', name: 'look', args: '{"q":' },
      { type: 'tool_call.delta', index: 2, id: 't1', name: 'look', args: '{"q":"x"}' },
      { type: 'tool_call', id: 't1', name: 'look', input: '{"q":"x"}' },
      { type: 'usage', inputTokens: 9, outputTokens: 12 },
      { type: 'done', reason: 'tool_calls' },
    ]);
    expect(seen?.url).toBe('/v1/messages');
    expect(seen?.headers['x-api-key']).toBe('sk');
    expect(seen?.headers['anthropic-version']).toBe('2023-06-01');
    expect(seen?.body).toMatchObject({ model: 'm', system: 'Be brief.', max_tokens: 100, stream: true });
  });

  it('fails on an in-stream overload as retryable', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse([{ type: 'error', error: { type: 'overloaded_error' } }]),
    };
    const error = await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' })).catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ failure: 'unavailable', retryable: true });
  });
});

describe('tool traffic on the wire (agent turns, A2.2)', () => {
  const agentRequest = (): ModelRequest =>
    request({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Read a.ts' }] },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Reading.' },
            { type: 'tool_use', id: 'u1', name: 'read_file', input: { path: 'a.ts' } },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'u1', content: 'export {}', isError: false }] },
      ],
      tools: [{ name: 'read_file', description: 'Reads a file.', inputSchema: { type: 'object' } }],
    });
  const ended = (): void => {
    answer = { status: 200, type: 'text/event-stream', chunks: sse([{ type: 'message_stop' }]) };
  };

  it('anthropic: tool_use and tool_result blocks, and the tools list', async () => {
    ended();
    await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }), agentRequest());
    expect(seen?.body['tools']).toEqual([
      { name: 'read_file', description: 'Reads a file.', input_schema: { type: 'object' } },
    ]);
    expect(seen?.body['messages']).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Read a.ts' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Reading.' },
          { type: 'tool_use', id: 'u1', name: 'read_file', input: { path: 'a.ts' } },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'export {}', is_error: false }],
      },
    ]);
  });

  it('openai: tool_calls on the assistant message, a tool message per result, function tools', async () => {
    answer = { status: 200, type: 'text/event-stream', chunks: sse(['[DONE]']) };
    await collect(
      openAiProvider({ id: 'local', baseUrl: `${base}/v1/`, apiKey: 'k', tokenField: 'max_tokens' }),
      agentRequest(),
    );
    expect(seen?.body['tools']).toEqual([
      {
        type: 'function',
        function: { name: 'read_file', description: 'Reads a file.', parameters: { type: 'object' } },
      },
    ]);
    expect(seen?.body['messages']).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Read a.ts' },
      {
        role: 'assistant',
        content: 'Reading.',
        tool_calls: [{ id: 'u1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }],
      },
      { role: 'tool', tool_call_id: 'u1', content: 'export {}' },
    ]);
  });

  it('a provider with no tool calling gets the traffic as text (ollama), and the fake echoes it', async () => {
    answer = { status: 200, type: 'application/x-ndjson', chunks: [JSON.stringify({ done: true }) + '\n'] };
    await collect(ollamaProvider({ id: 'ollama', baseUrl: base }), agentRequest());
    expect(JSON.stringify(seen?.body['messages'])).toContain('[tool result: export {}]');
    expect(JSON.stringify(seen?.body['messages'])).toContain('[tool call read_file ');
  });
});

describe('google', () => {
  it('streams thoughts, text and usage, the key in a header', async () => {
    answer = {
      status: 200,
      type: 'text/event-stream',
      chunks: sse([
        { candidates: [{ content: { parts: [{ text: 'idea', thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: 'Answer' }] } }] },
        {
          candidates: [{ content: { parts: [{ text: '.' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, thoughtsTokenCount: 1 },
        },
      ]),
    };
    const events = await collect(
      googleProvider({ id: 'google', baseUrl: base, apiKey: 'g' }),
      request({ model: 'gemini-x' }),
    );
    expect(events).toEqual([
      { type: 'thinking', text: 'idea' },
      { type: 'text', text: 'Answer' },
      { type: 'text', text: '.' },
      { type: 'usage', inputTokens: 4, outputTokens: 3 },
      { type: 'done', reason: 'stop' },
    ]);
    expect(seen?.url).toBe('/v1beta/models/gemini-x:streamGenerateContent?alt=sse');
    expect(seen?.url).not.toContain('key=');
    expect(seen?.headers['x-goog-api-key']).toBe('g');
    expect(seen?.body).toMatchObject({ systemInstruction: { parts: [{ text: 'Be brief.' }] } });
  });
});

describe('ollama', () => {
  it('streams NDJSON lines', async () => {
    const lines = [
      { message: { thinking: 'so' } },
      { message: { content: 'Yes' } },
      { message: { content: '!' }, done: true, done_reason: 'stop', prompt_eval_count: 7, eval_count: 2 },
    ]
      .map((line) => JSON.stringify(line))
      .join('\n');
    answer = { status: 200, type: 'application/x-ndjson', chunks: lines.match(/[\s\S]{1,5}/g) ?? [] };
    const events = await collect(ollamaProvider({ id: 'ollama', baseUrl: base }));
    expect(events).toEqual([
      { type: 'thinking', text: 'so' },
      { type: 'text', text: 'Yes' },
      { type: 'text', text: '!' },
      { type: 'usage', inputTokens: 7, outputTokens: 2 },
      { type: 'done', reason: 'stop' },
    ]);
    expect(seen?.url).toBe('/api/chat');
    expect((seen?.body['messages'] as { images?: string[] }[])[1]?.images).toEqual(['AAAA']);
  });
});

describe('fake', () => {
  it('echoes deterministically', async () => {
    const events = await collect(fakeProvider({ delayMs: 0 }), request({ model: 'echo' }));
    const text = events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');
    expect(text).toBe('Echo: Hi [image image/png]');
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'stop' });
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    const events: ModelEvent[] = [];
    const run = (async () => {
      for await (const event of fakeProvider({ delayMs: 5 }).stream(
        request({ model: 'echo', signal: controller.signal }),
      )) {
        events.push(event);
        controller.abort();
      }
    })();
    await expect(run).rejects.toBeDefined();
    expect(events).toHaveLength(1);
  });
});

describe('gateway', () => {
  const config = (env: Record<string, string>) =>
    loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:', LLM_FAKE_DELAY_MS: '0', ...env });

  it('lists the catalog, marks unconfigured providers unavailable, never exposes keys', () => {
    const gateway = createGateway(
      config({ LLM_MODELS: 'anthropic/claude-sonnet-4-5,fake/echo', ANTHROPIC_API_KEY: 'secret' }),
    );
    expect(gateway.models.map((model) => [model.id, model.available])).toEqual([
      ['anthropic/claude-sonnet-4-5', true],
      ['fake/echo', true],
    ]);
    expect(JSON.stringify(gateway.models)).not.toContain('secret');
    const keyless = createGateway(config({ LLM_MODELS: 'openai/gpt-5,fake/echo' }));
    expect(keyless.models[0]?.available).toBe(false);
    expect(keyless.defaultModelId).toBe('fake/echo');
  });

  it('falls back before the first token, and names the model that answered', async () => {
    const gateway = createGateway(config({ LLM_MODELS: 'fake/fail,fake/echo', LLM_FALLBACK_MODELS: 'fake/echo' }));
    const events = [];
    for await (const event of gateway.stream({
      modelId: 'fake/fail',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'yo' }] }],
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    expect(events[0]).toEqual({ type: 'model', modelId: 'fake/echo' });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'stop' });
  });

  it('times out a silent model and tries the next', async () => {
    const silent: ModelProvider = {
      id: 'slow',
      async *stream(req) {
        await new Promise((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        });
        yield { type: 'done', reason: 'stop' };
      },
    };
    const cfg = config({ LLM_MODELS: 'slow/m,fake/echo', LLM_FALLBACK_MODELS: 'fake/echo', LLM_TIMEOUT_MS: '30' });
    const gateway = createGateway(
      cfg,
      new Map([
        ['slow', silent],
        ['fake', fakeProvider({ delayMs: 0 })],
      ]),
    );
    const events = [];
    for await (const event of gateway.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }] }],
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    expect(events[0]).toEqual({ type: 'model', modelId: 'fake/echo' });
  });

  it('throws the last failure when the whole chain is down', async () => {
    const gateway = createGateway(config({ LLM_MODELS: 'fake/fail' }));
    const run = async () => {
      for await (const _event of gateway.stream({
        messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }] }],
        signal: new AbortController().signal,
      })) {
        // drain
      }
    };
    await expect(run()).rejects.toMatchObject({ failure: 'unavailable' });
  });
});

describe('effort reaches the vendor (and is left out where a model has no knob)', () => {
  const ended = (type: string, chunks: string[]): void => {
    answer = { status: 200, type, chunks };
  };
  const sseEnd = (): void => {
    ended('text/event-stream', sse([{ type: 'message_stop' }, '[DONE]']));
  };
  const chat = async (provider: ModelProvider, model: string, effort?: ModelRequest['effort']): Promise<Seen> => {
    sseEnd();
    seen = undefined;
    await collect(provider, request({ model, ...(effort === undefined ? {} : { effort }) }));
    const sent = seen as Seen | undefined;
    if (sent === undefined) throw new Error('nothing was sent');
    return sent;
  };
  const anthropic = (): ModelProvider => anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' });
  const fireworks = (): ModelProvider =>
    openAiProvider({ id: 'fireworks', baseUrl: base, apiKey: 'k', tokenField: 'max_tokens' });
  const openai = (): ModelProvider =>
    openAiProvider({ id: 'openai', baseUrl: base, apiKey: 'k', tokenField: 'max_completion_tokens' });
  const local = (): ModelProvider => openAiProvider({ id: 'local', baseUrl: base, tokenField: 'max_tokens' });

  it('anthropic: output_config.effort on a model that takes it; nothing on Haiku 4.5; max is high on Opus 4.5', async () => {
    expect((await chat(anthropic(), 'claude-sonnet-5-5', 'low')).body['output_config']).toEqual({ effort: 'low' });
    expect((await chat(anthropic(), 'claude-opus-5-5', 'max')).body['output_config']).toEqual({ effort: 'max' });
    expect((await chat(anthropic(), 'claude-opus-4-5', 'max')).body['output_config']).toEqual({ effort: 'high' });
    expect((await chat(anthropic(), 'claude-haiku-4-5', 'low')).body).not.toHaveProperty('output_config');
    expect((await chat(anthropic(), 'claude-sonnet-5-5')).body).not.toHaveProperty('output_config');
  });

  it('openai: reasoning_effort on o-series and GPT-5 (max is high); nothing on GPT-4o', async () => {
    expect((await chat(openai(), 'gpt-5-mini', 'low')).body['reasoning_effort']).toBe('low');
    expect((await chat(openai(), 'o3', 'max')).body['reasoning_effort']).toBe('high');
    expect((await chat(openai(), 'gpt-4o', 'low')).body).not.toHaveProperty('reasoning_effort');
  });

  it('fireworks: reasoning_effort on GLM, Kimi and Qwen; nothing on a model with no reasoning', async () => {
    expect((await chat(fireworks(), 'accounts/fireworks/models/glm-5p3-flash', 'low')).body['reasoning_effort']).toBe(
      'low',
    );
    expect((await chat(fireworks(), 'accounts/fireworks/models/kimi-k3', 'medium')).body['reasoning_effort']).toBe(
      'medium',
    );
    expect(
      (await chat(fireworks(), 'accounts/fireworks/models/llama-v3p3-70b-instruct', 'low')).body,
    ).not.toHaveProperty('reasoning_effort');
    expect((await chat(fireworks(), 'accounts/fireworks/models/glm-5p3')).body).not.toHaveProperty('reasoning_effort');
  });

  it('none on a hosted vendor (no switch to turn thinking off) is its lowest level', async () => {
    expect((await chat(anthropic(), 'claude-sonnet-5-5', 'none')).body['output_config']).toEqual({ effort: 'low' });
    expect((await chat(openai(), 'gpt-5-mini', 'none')).body['reasoning_effort']).toBe('low');
    expect((await chat(fireworks(), 'accounts/fireworks/models/glm-5p3-flash', 'none')).body['reasoning_effort']).toBe(
      'low',
    );
  });

  it('local (llama.cpp): chat_template_kwargs, none switching thinking off and low thinking briefly', async () => {
    expect((await chat(local(), 'qwen3-coder-30b', 'none')).body['chat_template_kwargs']).toEqual({
      enable_thinking: false,
      reasoning_effort: 'low',
    });
    expect((await chat(local(), 'qwen3-coder-30b', 'low')).body['chat_template_kwargs']).toEqual({
      enable_thinking: true,
      reasoning_effort: 'low',
    });
    expect((await chat(local(), 'qwen3-coder-30b', 'high')).body['chat_template_kwargs']).toEqual({
      enable_thinking: true,
      reasoning_effort: 'medium',
    });
    expect((await chat(local(), 'mistral-7b', 'low')).body).not.toHaveProperty('chat_template_kwargs');
    expect((await chat(local(), 'mistral-7b', 'none')).body).not.toHaveProperty('chat_template_kwargs');
  });

  it('local Qwen4 (its template takes only off | low | high | xhigh and raises on anything else)', async () => {
    // Measured on the GPU fleet 2026-12-13: thinking off with `low` → "Conflicting thinking settings" (HTTP 500);
    // `medium`, `max` and `minimal` → "Unexpected reasoning effort"; off, low, high and xhigh answer.
    const accepted = new Set(['low', 'high', 'xhigh']);
    expect((await chat(local(), 'qwen4-35b-a3b', 'none')).body['chat_template_kwargs']).toEqual({
      enable_thinking: false,
      reasoning_effort: 'off',
    });
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max'] as const) {
      const kwargs = (await chat(local(), 'qwen4-35b-a3b-1m', effort)).body['chat_template_kwargs'] as {
        enable_thinking: boolean;
        reasoning_effort: string;
      };
      expect(kwargs.enable_thinking).toBe(true);
      expect(accepted.has(kwargs.reasoning_effort), `${effort} → ${kwargs.reasoning_effort}`).toBe(true);
    }
    expect((await chat(local(), 'qwen4-35b-a3b', 'high')).body['chat_template_kwargs']).toMatchObject({
      reasoning_effort: 'high',
    });
  });

  it('local Qwen (the Qwen3.8 template reads xhigh | medium | low): one rung lower, so medium is brief', async () => {
    const level = async (effort: 'medium' | 'high' | 'xhigh' | 'max') =>
      ((await chat(local(), 'qwen3.8-27b', effort)).body['chat_template_kwargs'] as Record<string, unknown>)[
        'reasoning_effort'
      ];
    expect(await level('medium')).toBe('low');
    expect(await level('high')).toBe('medium');
    expect(await level('xhigh')).toBe('xhigh');
    expect(await level('max')).toBe('xhigh');
    // Another family keeps the three-level reading.
    expect((await chat(local(), 'gpt-oss-120b', 'medium')).body['chat_template_kwargs']).toEqual({
      enable_thinking: true,
      reasoning_effort: 'medium',
    });
  });

  it('a local model’s thinking has a high safety ceiling by effort, with a wrap-up message; max has none', async () => {
    const body = async (effort: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max') =>
      (await chat(local(), 'qwen3.8-27b', effort)).body;
    expect((await body('medium'))['thinking_budget_tokens']).toBe(16_384);
    expect((await body('medium'))['reasoning_budget_message']).toMatch(/decide .* act/);
    expect((await body('high'))['thinking_budget_tokens']).toBe(16_384);
    expect((await body('xhigh'))['thinking_budget_tokens']).toBe(32_768);
    expect(await body('max')).not.toHaveProperty('thinking_budget_tokens');
    // Low is a small window, well below medium's; none turns thinking off rather than budgeting it; a hosted vendor
    // never gets the field.
    expect((await body('low'))['thinking_budget_tokens']).toBe(2_048);
    expect((await body('low'))['reasoning_budget_message']).toMatch(/decide .* act/);
    expect(await body('none')).not.toHaveProperty('thinking_budget_tokens');
    expect((await body('none'))['chat_template_kwargs']).toMatchObject({ enable_thinking: false });
    expect((await chat(fireworks(), 'accounts/fireworks/models/kimi-k3', 'medium')).body).not.toHaveProperty(
      'thinking_budget_tokens',
    );
  });

  it('ollama: no effort control, so effort is not sent', async () => {
    ended('application/x-ndjson', ['{"done":true}\n']);
    seen = undefined;
    await collect(ollamaProvider({ id: 'ollama', baseUrl: base }), request({ model: 'llama3.2', effort: 'low' }));
    expect(JSON.stringify((seen as Seen | undefined)?.body)).not.toMatch(/effort|think/);
  });
});

describe('anthropic prompt caching (spend tripwire research 2026-12-02: 0 of 270 billed calls read a cache)', () => {
  const longSystem = 'You are the coder. '.repeat(200); // ~3,800 characters: above the cacheable minimum
  const loop = (overrides: Partial<ModelRequest> = {}): ModelRequest =>
    request({
      system: longSystem,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Read a.ts' }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'read_file', input: { path: 'a.ts' } }] },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'u1', content: 'export {}', isError: false }] },
      ],
      tools: [
        { name: 'read_file', description: 'Reads a file.', inputSchema: { type: 'object' } },
        { name: 'write_file', description: 'Writes a file.', inputSchema: { type: 'object' } },
      ],
      ...overrides,
    });
  const ended = (): void => {
    answer = { status: 200, type: 'text/event-stream', chunks: sse([{ type: 'message_stop' }]) };
  };

  it('an agent loop marks the end of the system prompt and turns on automatic caching for the conversation', async () => {
    ended();
    await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }), loop());
    expect(seen?.body['system']).toEqual([{ type: 'text', text: longSystem, cache_control: { type: 'ephemeral' } }]);
    expect(seen?.body['cache_control']).toEqual({ type: 'ephemeral' });
    // one explicit breakpoint only: the tools render before the system prompt, so its marker covers them
    expect(JSON.stringify(seen?.body['tools'])).not.toContain('cache_control');
    expect(JSON.stringify(seen?.body['messages'])).not.toContain('cache_control');
  });

  it('with no system prompt the last tool carries the prefix marker', async () => {
    ended();
    const tools = Array.from({ length: 12 }, (_, index) => ({
      name: `tool_${String(index)}`,
      description: 'Does one careful thing to the project and reports exactly what changed. '.repeat(3),
      inputSchema: { type: 'object' },
    }));
    const noSystem = loop({ tools });
    const { system: _dropped, ...withoutSystem } = noSystem;
    await collect(anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }), withoutSystem);
    const sent = seen?.body['tools'] as readonly Record<string, unknown>[];
    expect(sent.at(-1)?.['cache_control']).toEqual({ type: 'ephemeral' });
    expect(sent.slice(0, -1).some((tool) => 'cache_control' in tool)).toBe(false);
    expect(seen?.body['system']).toBeUndefined();
  });

  it('a one-off call with no tools caches its long prefix but never writes its unique tail', async () => {
    ended();
    await collect(
      anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }),
      request({
        system: longSystem,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Classify this.' }] }],
      }),
    );
    expect(seen?.body['system']).toEqual([{ type: 'text', text: longSystem, cache_control: { type: 'ephemeral' } }]);
    expect(seen?.body['cache_control']).toBeUndefined();
  });

  it('control: a prefix below the cacheable minimum spends no breakpoint on it', async () => {
    ended();
    await collect(
      anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }),
      request({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }] }),
    );
    expect(seen?.body['system']).toBe('Be brief.');
    expect(seen?.body['cache_control']).toBeUndefined();
  });
});
