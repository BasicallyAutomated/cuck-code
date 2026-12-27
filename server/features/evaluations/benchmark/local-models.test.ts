import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { accountServes, catalogueOf, defaultChains, DEFAULT_CATALOGUE, type AccountRef } from '@cuckcode/model-routing';
import { familyFor } from '@cuckcode/agent-runtime/profiles';
import { checkLocalServer, isFree, localRunFor } from './local-models.ts';
import { poolEngine } from './pool-model.ts';
import { pricedCatalogue } from './spend.ts';

const catalogue = catalogueOf();
const LOCAL = ['openai/qwen3.8-27b', 'openai/inkling-2-mini'] as const;

let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => {
    if (server === null) resolve();
    else
      server.close(() => {
        resolve();
      });
  });
  server = null;
});

/** A stand-in llama-server answering `GET /v1/models` with `ids` (or `status`). */
async function fakeServer(ids: readonly string[], status = 200): Promise<string> {
  server = createServer((req, res) => {
    if (req.url !== '/v1/models') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) }));
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
}

describe('local llama.cpp models in the benchmark', () => {
  it('the two local models are catalogued at $0, with tools, 256K, and served by an openai account', () => {
    const account = { vendor: 'openai-compatible', serves: [] } as unknown as AccountRef;
    for (const id of LOCAL) {
      const entry = catalogue.get(id);
      expect(entry?.vendor).toBe('openai-compatible');
      expect(entry?.capabilities).toContain('tools');
      expect(entry?.contextTokens).toBe(262_144);
      expect(isFree(catalogue, id)).toBe(true);
      expect(accountServes(account, id)).toBe(true);
      expect(familyFor(id).family).toBe('open-weight');
    }
    // Control: a paid OpenAI model is neither free nor open-weight; an unpriced one is not free either.
    expect(isFree(catalogue, 'openai/gpt-5')).toBe(false);
    expect(familyFor('openai/gpt-5').family).toBe('gpt');
    expect(isFree(catalogue, 'fireworks/glm-5p3')).toBe(false);
    expect(
      isFree(
        pricedCatalogue(catalogue, 'fireworks/glm-5p3', { inputPerMTok: 0, outputPerMTok: 0 }),
        'fireworks/glm-5p3',
      ),
    ).toBe(true);
  });

  it('a real OpenAI key never gets a local model in its default chains', () => {
    const chains = defaultChains({
      models: DEFAULT_CATALOGUE.filter((entry) => entry.vendor === 'openai-compatible'),
    });
    const named = chains.flatMap((chain) => chain.entries.map((entry) => entry.modelId));
    for (const id of LOCAL) expect(named).not.toContain(id);
    // Control: on a server that lists only the local model (llama-server), it is the standard choice.
    const onLlama = defaultChains({ models: DEFAULT_CATALOGUE.filter((entry) => entry.id === LOCAL[0]) });
    expect(onLlama.find((chain) => chain.role === 'coder')?.entries[0]?.modelId).toBe(LOCAL[0]);
  });

  it('a local run points the openai account at the server and carries no real key', () => {
    const qwen = localRunFor(catalogue, 'openai/qwen3.8-27b', undefined);
    expect(qwen).toMatchObject({ kind: 'local', baseUrl: 'http://127.0.0.1:8080/v1' });
    if (qwen.kind !== 'local') throw new Error('not local');
    expect(Object.keys(qwen.source).sort()).toEqual(['OPENAI_API_KEY', 'OPENAI_BASE_URL']);
    expect(qwen.source['OPENAI_API_KEY']).not.toBe(process.env['OPENAI_API_KEY'] ?? 'x');
    expect(localRunFor(catalogue, 'openai/inkling-2-mini', undefined)).toMatchObject({
      baseUrl: 'http://127.0.0.1:8081/v1',
    });
    expect(localRunFor(catalogue, 'openai/gpt-5', 'http://127.0.0.1:9/v1/')).toMatchObject({
      kind: 'local',
      baseUrl: 'http://127.0.0.1:9/v1',
    });
    // Controls: a vendor model is not local; --base-url on another vendor's model is refused.
    expect(localRunFor(catalogue, 'openai/gpt-5', undefined)).toEqual({ kind: 'vendor' });
    expect(localRunFor(catalogue, 'fireworks/glm-5p3', 'http://127.0.0.1:9/v1').kind).toBe('refused');
  });

  it('the server must be up and serve that very model', async () => {
    expect(await checkLocalServer(await fakeServer(['qwen3.8-27b']), 'qwen3.8-27b')).toBeNull();
    await new Promise<void>((resolve) =>
      server?.close(() => {
        resolve();
      }),
    );
    // Controls: the other model loaded, a server still loading, and nothing listening are each refused.
    expect(await checkLocalServer(await fakeServer(['inkling-2-mini']), 'qwen3.8-27b')).toMatch(
      /serves inkling-2-mini/,
    );
    await new Promise<void>((resolve) =>
      server?.close(() => {
        resolve();
      }),
    );
    expect(await checkLocalServer(await fakeServer([], 503), 'qwen3.8-27b')).toMatch(/HTTP 503/);
    await new Promise<void>((resolve) =>
      server?.close(() => {
        resolve();
      }),
    );
    server = null;
    expect(await checkLocalServer('http://127.0.0.1:9/v1', 'qwen3.8-27b')).toMatch(/no server/);
  });
});

describe('a local run through the pool engine', () => {
  /** A stand-in llama-server's chat endpoint: records the `model` of each call and answers one short SSE reply. */
  async function fakeChat(seen: string[]): Promise<string> {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const parsed = JSON.parse(body === '' ? '{}' : body) as { model?: string };
        seen.push(parsed.model ?? '');
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
        chunk({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] });
        chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 1 } });
        res.end('data: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
  }

  const request = (modelId: string | null) => ({
    ledger: { kind: 'project' as const, projectId: 'benchmark' },
    tier: null,
    modelId,
    system: 'be brief',
    messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
    tools: [],
    signal: new AbortController().signal,
  });

  it("sends each call to the run's own model, at $0, holding no other vendor's key", async () => {
    const seen: string[] = [];
    const base = await fakeChat(seen);
    const run = localRunFor(catalogue, 'openai/qwen3.8-27b', base);
    if (run.kind !== 'local') throw new Error('not local');
    const engine = await poolEngine(
      {},
      { vendors: ['openai-compatible'], source: { ...run.source, FIREWORKS_API_KEY: 'must-not-be-used' } },
    );
    try {
      const done = [];
      for await (const event of engine.model.stream(request('openai/qwen3.8-27b')))
        if (event.type === 'done') done.push(event);
      expect(seen).toEqual(['qwen3.8-27b']);
      expect(done[0]?.modelId).toBe('openai/qwen3.8-27b');
      const totals = await engine.ledgerTotals();
      expect(totals).toMatchObject({ calls: 1, costUsd: 0, unpricedCalls: 0 });
      // Control: with no model named, the job's chain picks one (GPT-5 mini), which the pin exists to prevent.
      for await (const _ of engine.model.stream(request(null))) {
        // Drain the stream: only the model it chose is looked at.
      }
      expect(seen[1]).toBe('gpt-5-mini');
    } finally {
      await engine.close();
    }
  });
});
