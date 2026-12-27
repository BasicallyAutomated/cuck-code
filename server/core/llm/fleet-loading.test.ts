/**
 * The GPU fleet's cold start (2026-12-13). On a streamed call the fleet's gateway sends SSE comment lines before the answer:
 * `: fleet: loading <model> on <node> (<gpu>) <n>s` every 2 s, then `: fleet: replica <jobId>`. The OpenAI-compatible
 * adapter says them as a `status` (where it loads, once per change; `model-ready` when loaded), and a call that is only
 * loading is not a call that never answered. A local stand-in, no network, no real model.
 */
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.ts';
import { configuredProviders, createGateway } from './gateway.ts';
import { fleetLine, openAiProvider } from './providers/openai.ts';
import type { ModelEvent, ModelRequest } from './types.ts';

/** What the stand-in fleet writes: a line, or a pause (ms) between lines. */
type Step = string | number;

let server: Server;
let base = '';
let script: Step[] = [];

const data = (event: unknown) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`;
const ANSWER: Step[] = [
  data({ choices: [{ delta: { content: 'Hello' } }] }),
  data({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  data('[DONE]'),
];

async function play(response: ServerResponse, steps: readonly Step[]): Promise<void> {
  for (const step of steps) {
    if (typeof step === 'number') await new Promise((resolve) => setTimeout(resolve, step));
    else response.write(step);
  }
  response.end();
}

beforeAll(async () => {
  server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.flushHeaders();
      void play(response, script);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const request = (): ModelRequest => ({
  model: 'qwen4-35b-a3b',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
  maxOutputTokens: 64,
  signal: new AbortController().signal,
});

async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('the GPU fleet loading lines', () => {
  it('reads a loading line, a placed one and the replica line; any other comment is nothing', () => {
    expect(fleetLine('fleet: loading qwen4-35b-a3b on pending (no GPU yet) 0s')).toEqual({
      kind: 'loading',
      detail: 'qwen4-35b-a3b',
    });
    expect(fleetLine('fleet: loading qwen4-35b-a3b on node7 (RTX 5090) 42s')).toEqual({
      kind: 'loading',
      detail: 'qwen4-35b-a3b on node7 (RTX 5090)',
    });
    expect(fleetLine('fleet: replica job-17')).toEqual({ kind: 'ready' });
    expect(fleetLine('keep-alive')).toBeNull();
  });

  it('says the load (once per place), then that it is loaded, then the answer', async () => {
    script = [
      ': fleet: loading qwen4-35b-a3b on pending (no GPU yet) 0s\n\n',
      ': fleet: loading qwen4-35b-a3b on node7 (RTX 5090) 2s\n\n',
      ': fleet: loading qwen4-35b-a3b on node7 (RTX 5090) 4s\n\n',
      ': keep-alive\n\n',
      ': fleet: replica job-17\n\n',
      ...ANSWER,
    ];
    const provider = openAiProvider({ id: 'openai', baseUrl: base, tokenField: 'max_tokens' });
    expect(await collect(provider.stream(request()))).toEqual([
      { type: 'status', status: 'model-starting', detail: 'qwen4-35b-a3b' },
      { type: 'status', status: 'model-starting', detail: 'qwen4-35b-a3b on node7 (RTX 5090)' },
      { type: 'status', status: 'model-ready' },
      { type: 'text', text: 'Hello' },
      { type: 'done', reason: 'stop' },
    ] satisfies ModelEvent[]);
  });

  it('a load that fails (the error event after the loading lines) fails the call, worth the next model', async () => {
    script = [
      ': fleet: loading qwen4-35b-a3b on node7 (RTX 5090) 0s\n\n',
      data({ error: { message: 'fleet: qwen4-35b-a3b failed to load on node7' } }),
    ];
    const provider = openAiProvider({ id: 'openai', baseUrl: base, tokenField: 'max_tokens' });
    const said: unknown[] = [];
    const failure = await (async () => {
      for await (const event of provider.stream(request())) said.push(event);
    })().catch((error: unknown) => error);
    expect(said).toEqual([{ type: 'status', status: 'model-starting', detail: 'qwen4-35b-a3b on node7 (RTX 5090)' }]);
    expect(failure).toMatchObject({ failure: 'unavailable', retryable: true });
    expect(String(failure)).toContain('failed to load');
  });

  it('a call only loading is not timed out by the first-word timeout while the lines keep coming', async () => {
    // The gateway gives a call LLM_TIMEOUT_MS for its first event; the load here takes three times that.
    const loading = Array.from({ length: 6 }, (_, at): Step[] => [
      `: fleet: loading qwen4-35b-a3b on node7 (RTX 5090) ${String(at * 2)}s\n\n`,
      50,
    ]).flat();
    script = [...loading, ': fleet: replica job-17\n\n', ...ANSWER];
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'sqlite::memory:',
      OPENAI_COMPATIBLE_BASE_URL: base,
      LLM_MODELS: 'local/qwen4-35b-a3b',
      LLM_DEFAULT_MODEL: 'local/qwen4-35b-a3b',
      LLM_TIMEOUT_MS: '100',
      LLM_CATALOGUE_REFRESH_HOURS: '0',
    });
    const gateway = createGateway(config, configuredProviders(config));
    const events = await collect(
      gateway.stream({
        modelId: 'local/qwen4-35b-a3b',
        messages: request().messages,
        signal: new AbortController().signal,
      }),
    );
    expect(events).toContainEqual({ type: 'text', text: 'Hello' });
    expect(events[1]).toEqual({
      type: 'status',
      status: 'model-starting',
      detail: 'qwen4-35b-a3b on node7 (RTX 5090)',
    });
  });
});
