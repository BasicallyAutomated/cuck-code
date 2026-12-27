/**
 * The live model catalogue (shakeout item 10, 2026-11-19): the engine asks each configured vendor for its model
 * list and the picker offers every chat model the keys can use, newest first per vendor, with LLM_MODELS only pins.
 * The vendors are stand-in `fetch`es answering in the shapes the real APIs answered on 2026-11-19 (Anthropic pages by
 * `has_more`/`last_id`; Fireworks lists embeddings, rerankers and routers beside the chat models).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { liveCatalogue, setLiveCatalogue, usableCatalogue } from '@cuckcode/model-routing';
import { loadConfig } from '../config.ts';
import { contextWindowFor } from '../../features/chat/repo.ts';
import { createGateway } from './gateway.ts';
import { createLiveCatalogue, entriesFor, openAiCompatibleSource } from './live-catalogue.ts';

afterEach(() => {
  setLiveCatalogue(null);
});

const config = (env: Record<string, string>) =>
  loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:', LLM_FAKE_DELAY_MS: '0', ...env });

const KEYS = { ANTHROPIC_API_KEY: 'sk-ant-test', FIREWORKS_API_KEY: 'fw-test' };

const anthropicPages = [
  {
    data: [
      {
        id: 'claude-fable-5-2',
        display_name: 'Claude Fable 5.2',
        created_at: '2026-11-09T18:30:00Z',
        max_input_tokens: 1_000_000,
        max_tokens: 128_000,
        capabilities: {
          image_input: { supported: true },
          pdf_input: { supported: true },
          thinking: { supported: true },
        },
      },
      {
        id: 'claude-haiku-5-5',
        display_name: 'Claude Haiku 5.5',
        created_at: '2026-10-07T18:00:00Z',
        max_input_tokens: 1_000_000,
        max_tokens: 128_000,
      },
    ],
    has_more: true,
    last_id: 'claude-haiku-5-5',
  },
  {
    data: [
      {
        id: 'claude-sonnet-5-5',
        display_name: 'Claude Sonnet 5.5',
        created_at: '2026-09-28T00:00:00Z',
        max_input_tokens: 1_000_000,
      },
    ],
    has_more: false,
    last_id: 'claude-sonnet-5-5',
  },
];

const fireworksList = {
  object: 'list',
  data: [
    {
      id: 'accounts/fireworks/models/glm-5p3',
      created: 1787895551,
      kind: 'HF_BASE_MODEL',
      supports_chat: true,
      supports_tools: true,
      context_length: 1_048_576,
    },
    {
      id: 'accounts/fireworks/models/kimi-k3p1-pro',
      created: 1793662116,
      kind: 'HF_BASE_MODEL',
      supports_chat: false,
      supports_image_input: true,
      supports_tools: true,
      context_length: 1_048_576,
    },
    {
      id: 'accounts/fireworks/models/deepseek-v4p1-flash',
      created: 1789019014,
      kind: 'HF_BASE_MODEL',
      supports_chat: true,
      supports_tools: true,
      context_length: 1_048_576,
    },
    {
      id: 'accounts/fireworks/models/qwen3-embedding-8b',
      created: 1755707090,
      kind: 'EMBEDDING_MODEL',
      supports_chat: true,
      context_length: 40_960,
    },
    {
      id: 'accounts/fireworks/models/qwen3-reranker-8b',
      created: 1759865045,
      kind: 'EMBEDDING_MODEL',
      supports_chat: true,
      context_length: 40_960,
    },
    // Routers stand for other models: never a picker entry (overnight 2026-11-19, the 40-entry soup).
    {
      id: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot',
      created: 1790000000,
      kind: 'HF_BASE_MODEL',
      supports_chat: true,
      supports_tools: true,
    },
    { id: 'accounts/fireworks/models/auto', created: 1790000001, supports_chat: true, supports_tools: true },
    { id: 'accounts/firerouter/models/auto', created: 1790000002, supports_chat: true, supports_tools: true },
    {
      id: 'accounts/fireworks/models/rune',
      created: 1792518104,
      kind: 'HF_BASE_MODEL',
      supports_chat: false,
      supports_tools: false,
    },
  ],
};

interface Call {
  readonly url: string;
  readonly headers: Record<string, string>;
}

function vendors(options: { readonly failFireworks?: boolean } = {}) {
  const calls: Call[] = [];
  const fetchFn = ((input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.startsWith('https://api.anthropic.com/v1/models')) {
      const page =
        new URL(url).searchParams.get('after_id') === 'claude-haiku-5-5' ? anthropicPages[1] : anthropicPages[0];
      return Promise.resolve(Response.json(page));
    }
    if (url.startsWith('https://api.fireworks.ai/inference/v1/models')) {
      return Promise.resolve(
        options.failFireworks === true ? new Response('down', { status: 503 }) : Response.json(fireworksList),
      );
    }
    return Promise.resolve(new Response('no', { status: 404 }));
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('the live catalogue', () => {
  it('asks each vendor (paging Anthropic, the key only in the header) and lists every chat model, newest first', async () => {
    const cfg = config(KEYS);
    const { fetchFn, calls } = vendors();
    const gateway = createGateway(cfg, undefined, { live: createLiveCatalogue(cfg, { fetch: fetchFn }) });
    await gateway.ready?.();

    expect(calls.filter((call) => call.url.includes('anthropic'))).toHaveLength(2);
    expect(calls.every((call) => !call.url.includes('sk-ant-test') && !call.url.includes('fw-test'))).toBe(true);
    expect(calls.find((call) => call.url.includes('anthropic'))?.headers['x-api-key']).toBe('sk-ant-test');

    const ids = gateway.models.map((model) => model.id);
    // No pins: what the vendors list, Anthropic first, each vendor newest first; no embedder or reranker in a chat picker.
    expect(ids).toEqual([
      'anthropic/claude-fable-5-2',
      'anthropic/claude-haiku-5-5',
      'anthropic/claude-sonnet-5-5',
      'fireworks/kimi-k3p1-pro',
      'fireworks/accounts/fireworks/models/deepseek-v4p1-flash',
      'fireworks/glm-5p3',
    ]);
    expect(JSON.stringify(gateway.models)).not.toMatch(/embedding|reranker|rune|sk-ant-test|routers|auto/);
    // A model no preset names reads as a name, not its bare id.
    expect(gateway.find('fireworks/accounts/fireworks/models/deepseek-v4p1-flash')?.name).toBe(
      'DeepSeek V4.1 Flash (Fireworks)',
    );
    expect(gateway.find('anthropic/claude-haiku-5-5')?.name).toBe('Claude Haiku 5.5');

    const fable = gateway.find('anthropic/claude-fable-5-2');
    expect(fable).toMatchObject({ name: 'Claude Fable 5.2', available: true, contextWindow: 1_000_000 });
    // A Fireworks model is called by its full path; the shipped names and tiers stay on the listed models.
    expect(gateway.find('fireworks/kimi-k3p1-pro')).toMatchObject({
      name: 'Kimi K3.1 Pro (Fireworks)',
      model: 'accounts/fireworks/models/kimi-k3p1-pro',
      available: true,
    });
    expect(gateway.find('fireworks/glm-5p3')?.model).toBe('accounts/fireworks/models/glm-5p3');
    expect(usableCatalogue().get('fireworks/kimi-k3p1-pro')?.tier).toBe('frontier');
    // Nothing pinned: the default is the newest STANDARD-tier model, never the frontier one at the top of the list.
    expect(gateway.defaultModelId).toBe('anthropic/claude-sonnet-5-5');
  });

  it('keeps LLM_MODELS as pins on top; a pinned model the vendor no longer lists is shown, never offered', async () => {
    const cfg = config({
      ...KEYS,
      LLM_MODELS: 'anthropic/claude-sonnet-5-5,fireworks/kimi-k2,fireworks/glm-5p3',
      LLM_DEFAULT_MODEL: 'fireworks/kimi-k2',
    });
    const gateway = createGateway(cfg, undefined, { live: createLiveCatalogue(cfg, { fetch: vendors().fetchFn }) });
    await gateway.ready?.();
    const ids = gateway.models.map((model) => model.id);
    expect(ids.slice(0, 3)).toEqual(['anthropic/claude-sonnet-5-5', 'fireworks/kimi-k2', 'fireworks/glm-5p3']);
    expect(ids).toContain('anthropic/claude-fable-5-2');
    expect(new Set(ids).size).toBe(ids.length);
    expect(gateway.find('fireworks/kimi-k2')?.available).toBe(false);
    expect(usableCatalogue().has('fireworks/kimi-k2')).toBe(false);
    expect(usableCatalogue().has('fireworks/qwen3-coder')).toBe(false);
    // The default named a retired model: the first pinned model a key can use answers instead.
    expect(gateway.defaultModelId).toBe('anthropic/claude-sonnet-5-5');
  });

  it('a short Fireworks pin the catalogue does not know is called by its full path', () => {
    const gateway = createGateway(config({ ...KEYS, LLM_MODELS: 'fireworks/minimax-m3' }));
    expect(gateway.models[0]).toMatchObject({
      id: 'fireworks/accounts/fireworks/models/minimax-m3',
      model: 'accounts/fireworks/models/minimax-m3',
    });
    expect(gateway.find('fireworks/minimax-m3')?.id).toBe('fireworks/accounts/fireworks/models/minimax-m3');
  });

  it('a vendor that stops answering keeps its last good list; one never read adds only its pins', async () => {
    const cfg = config(KEYS);
    const good = vendors();
    let fail = false;
    const flaky = ((input: string | URL, init?: RequestInit) =>
      fail && String(input).includes('fireworks')
        ? Promise.resolve(new Response('down', { status: 503 }))
        : good.fetchFn(input, init)) as typeof fetch;
    const live = createLiveCatalogue(cfg, { fetch: flaky });
    const gateway = createGateway(cfg, undefined, { live });
    await live.refresh({ force: true });
    fail = true;
    await live.refresh({ force: true });
    expect(gateway.models.some((model) => model.id === 'fireworks/kimi-k3p1-pro')).toBe(true);
    expect(live.status().find((row) => row.vendor === 'fireworks')?.error).toMatch(/503/);

    setLiveCatalogue(null);
    const never = createLiveCatalogue(cfg, { fetch: vendors({ failFireworks: true }).fetchFn });
    await never.refresh({ force: true });
    expect(liveCatalogue().listedVendors.has('fireworks')).toBe(false);
    expect(usableCatalogue().has('fireworks/glm-5p3')).toBe(true);
  });

  it('asks again only when the list is older than LLM_CATALOGUE_REFRESH_HOURS; 0 never asks', async () => {
    let now = new Date('2026-11-19T00:00:00Z');
    const { fetchFn, calls } = vendors();
    const live = createLiveCatalogue(config(KEYS), { fetch: fetchFn, now: () => now });
    await live.refresh();
    const first = calls.length;
    await live.refresh();
    expect(calls.length).toBe(first);
    now = new Date('2026-11-19T06:00:01Z');
    await live.refresh();
    expect(calls.length).toBe(first * 2);

    const off = vendors();
    await createLiveCatalogue(config({ ...KEYS, LLM_CATALOGUE_REFRESH_HOURS: '0' }), { fetch: off.fetchFn }).ready(50);
    expect(off.calls).toHaveLength(0);
  });

  it('with no key and no pin the picker is the test model; tests never reach a vendor on their own', async () => {
    const gateway = createGateway(config({}));
    expect(gateway.models.map((model) => model.id)).toEqual(['fake/echo']);
    const live = createLiveCatalogue(config(KEYS));
    await live.ready(50);
    expect(live.status()).toEqual([]);
  });
});

describe("the context meter's window (shakeout item 11)", () => {
  it("is the chat's model's own, else the default model's, never a fixed 128,000", async () => {
    const cfg = config({ ...KEYS, LLM_MODELS: 'anthropic/claude-haiku-5-5' });
    const gateway = createGateway(cfg, undefined, { live: createLiveCatalogue(cfg, { fetch: vendors().fetchFn }) });
    await gateway.ready?.();
    expect(contextWindowFor(gateway, 'anthropic/claude-haiku-5-5')).toBe(1_000_000);
    expect(contextWindowFor(gateway, null)).toBe(1_000_000);
    expect(contextWindowFor(undefined, 'anthropic/claude-haiku-5-5')).toBe(128_000);
  });
});

describe("a model on the person's own server may write its whole window (2026-11-27)", () => {
  const listing = {
    object: 'list',
    data: [
      { id: 'qwen3.8-27b', context_length: 262_144 },
      { id: 'some-local-model', context_length: 131_072 },
      { id: 'declared', context_length: 131_072, max_output_tokens: 8_192 },
    ],
  };
  const fetchOf = (body: unknown) => (() => Promise.resolve(Response.json(body))) as unknown as typeof fetch;
  const listed = (base: string) =>
    openAiCompatibleSource('openai-compatible', 'openai', base, 'k').list(
      fetchOf(listing),
      new AbortController().signal,
    );

  it('a LAN server: up to its context, a named limit wins, the shipped preset follows the server', async () => {
    const source = openAiCompatibleSource('openai-compatible', 'openai', 'http://10.0.0.5:8091/v1', 'k');
    const models = await listed('http://10.0.0.5:8091/v1');
    expect(models.map((model) => [model.vendorModel, model.maxOutputTokens])).toEqual([
      ['qwen3.8-27b', 262_144],
      ['some-local-model', 131_072],
      ['declared', 8_192],
    ]);
    const { entries } = entriesFor(source, models);
    expect(entries.find((entry) => entry.id === 'openai/qwen3.8-27b')?.maxOutputTokens).toBe(262_144);
    expect(entries.find((entry) => entry.id === 'openai/some-local-model')?.maxOutputTokens).toBe(131_072);
  });

  it("a vendor's API keeps the cautious default", async () => {
    const models = await listed('https://api.example.com/v1');
    expect(models.every((model) => model.vendorModel === 'declared' || model.maxOutputTokens === undefined)).toBe(true);
    const source = openAiCompatibleSource('openai-compatible', 'openai', 'https://api.example.com/v1', 'k');
    const { entries } = entriesFor(source, models);
    expect(entries.find((entry) => entry.id === 'openai/some-local-model')?.maxOutputTokens).toBe(16_384);
  });
});
