/**
 * Each job's default chain is built from what can run here (`defaultChains`): vendors with a paying account and the
 * models their own lists still have, one per vendor per tier of the job's intent. And a chain entry that cannot run
 * (no account pays for it, or its vendor retired it) is skipped by the walk with a hop saying so, never silently.
 * Each check has its control: the same call with the condition removed gives the other answer.
 */
import { describe, expect, it } from 'vitest';
import {
  catalogueOf,
  DEFAULT_CATALOGUE,
  defaultChains,
  vendorOfModel,
  walkChain,
  type CatalogueEntry,
  type Chain,
  type Role,
} from '@cuckcode/model-routing';
import { OLLAMA_LISTED } from './ollama-listed.ts';

const NOW = '2026-11-19T12:00:00.000Z';
const RETIRED = new Set(['fireworks/kimi-k2', 'fireworks/qwen3-coder']);
/** What a deployment with Anthropic and Fireworks keys sees: the vendors' lists, without the retired models. */
const LISTED = DEFAULT_CATALOGUE.filter(
  (entry) => (entry.vendor === 'anthropic' || entry.vendor === 'fireworks') && !RETIRED.has(entry.id),
);
const paidBy =
  (...vendors: string[]) =>
  (modelId: string): boolean =>
    vendors.includes(vendorOfModel(modelId));
const ids = (chains: readonly Chain[], role: Role): string[] =>
  chains.find((chain) => chain.role === role)?.entries.map((entry) => entry.modelId) ?? [];

describe('defaultChains: built from accounts and the live catalogue', () => {
  const chains = defaultChains({ models: LISTED, payable: paidBy('anthropic', 'fireworks') });

  it('keeps each job’s intent with the models that can run here', () => {
    expect(ids(chains, 'planner')).toEqual([
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
      'anthropic/claude-fable-5-2',
      'fireworks/kimi-k3p1-pro',
    ]);
    expect(ids(chains, 'coder')).toEqual([
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
    ]);
    // The reviewer has 20 seconds for one verdict: the fast tier first, then standard, every entry at low effort.
    expect(ids(chains, 'reviewer')).toEqual([
      'anthropic/claude-haiku-5-5',
      'fireworks/glm-5p3-flash',
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
    ]);
    expect(chains.find((chain) => chain.role === 'reviewer')?.entries.map((entry) => entry.effort)).toEqual([
      'low',
      'low',
      'low',
      'low',
    ]);
    expect(chains.find((chain) => chain.role === 'coder')?.entries.every((entry) => entry.effort === undefined)).toBe(
      true,
    );
    // GLM 5.3 Flash (2026-11-23) is Fireworks' fast model, after Haiku.
    expect(ids(chains, 'fast')).toEqual(['anthropic/claude-haiku-5-5', 'fireworks/glm-5p3-flash']);
    // Vision needs images: GLM 5.3 has none, Kimi K3 does.
    expect(ids(chains, 'vision')).toEqual([
      'anthropic/claude-sonnet-5-5',
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
    ]);
    expect(chains.find((chain) => chain.role === 'coder')?.entries[0]?.requires).toEqual(['tools']);
  });

  it('names no OpenAI, Ollama or retired model, and a job nothing here can do is empty', () => {
    for (const chain of chains)
      for (const entry of chain.entries) {
        expect(['anthropic', 'fireworks']).toContain(vendorOfModel(entry.modelId));
        expect(RETIRED.has(entry.modelId)).toBe(false);
      }
    // Fireworks' Qwen3 Embedding 8B and Reranker 8B do the Embedder and the Reranker (2026-11-25: they were priced only,
    // so the Embedder said no model could do its job while knowledge embedded with the first).
    expect(ids(chains, 'embedder')).toEqual(['fireworks/qwen3-embedding-8b']);
    expect(ids(chains, 'reranker')).toEqual(['fireworks/qwen3-reranker-8b']);
    // control: a job nothing here can do is empty (Anthropic alone has no embedding model)
    expect(ids(defaultChains({ models: LISTED, payable: paidBy('anthropic') }), 'embedder')).toEqual([]);
  });

  it('control: an OpenAI account puts OpenAI models back, each in its tier', () => {
    const withOpenAi = defaultChains({
      models: [...LISTED, ...DEFAULT_CATALOGUE.filter((entry) => entry.vendor === 'openai-compatible')],
      payable: paidBy('anthropic', 'fireworks', 'openai'),
    });
    expect(ids(withOpenAi, 'planner')).toContain('openai/gpt-5');
    expect(ids(withOpenAi, 'embedder')).toEqual(['fireworks/qwen3-embedding-8b', 'openai/text-embedding-3-small']);
    // Listed but nobody pays: still left out.
    const unpaid = defaultChains({
      models: [...LISTED, ...DEFAULT_CATALOGUE.filter((entry) => entry.vendor === 'openai-compatible')],
      payable: paidBy('anthropic', 'fireworks'),
    });
    expect(ids(unpaid, 'planner')).not.toContain('openai/gpt-5');
  });

  it('control: a retired model the vendor still listed would be chosen; once it is gone the next one is', () => {
    const k3: CatalogueEntry | undefined = LISTED.find((entry) => entry.id === 'fireworks/kimi-k3');
    if (k3 === undefined) throw new Error('no kimi-k3');
    const withoutK3 = LISTED.filter((entry) => entry.id !== 'fireworks/kimi-k3');
    // Kimi K2 listed, K3 not: K2 is Fireworks' strong model.
    const k2 = DEFAULT_CATALOGUE.find((entry) => entry.id === 'fireworks/kimi-k2') as CatalogueEntry;
    expect(
      ids(defaultChains({ models: [...withoutK3, k2], payable: paidBy('anthropic', 'fireworks') }), 'planner'),
    ).toContain('fireworks/kimi-k2');
    expect(
      ids(defaultChains({ models: withoutK3, payable: paidBy('anthropic', 'fireworks') }), 'planner'),
    ).not.toContain('fireworks/kimi-k2');
  });

  it('a vendor with no known model at a tier is represented by its newest listed model of that tier', () => {
    const flash = (id: string): CatalogueEntry => ({
      id,
      vendor: 'fireworks',
      vendorModel: id.slice('fireworks/'.length),
      displayName: id,
      tier: 'fast',
      tierSource: 'manual',
      capabilities: ['tools'],
      contextTokens: 32_768,
      maxOutputTokens: 4096,
      price: null,
    });
    const embed: CatalogueEntry = {
      ...flash('fireworks/accounts/fireworks/models/nomic-embed'),
      capabilities: ['embeddings'],
    };
    const older = flash('fireworks/accounts/fireworks/models/old-flash');
    const newer = flash('fireworks/accounts/fireworks/models/new-flash');
    // Without the shipped Fireworks embedder: the vendor's newest embedding model stands for it.
    const chains2 = defaultChains({
      models: [...LISTED.filter((entry) => entry.id !== 'fireworks/qwen3-embedding-8b'), older, newer, embed],
      payable: paidBy('anthropic', 'fireworks'),
      createdAt: new Map([
        [older.id, 1],
        [newer.id, 2],
        [embed.id, 3],
      ]),
    });
    expect(ids(chains2, 'fast')).toEqual(['anthropic/claude-haiku-5-5', newer.id]);
    // An embedding model only ever serves the embedder.
    expect(ids(chains2, 'embedder')).toEqual([embed.id]);
    expect(ids(chains2, 'extractor')).not.toContain(embed.id);
  });

  it('with no account at all, every default chain is empty (the call then waits for an account)', () => {
    for (const chain of defaultChains({ models: LISTED, payable: () => false })) expect(chain.entries).toEqual([]);
  });
});

describe('defaultChains: a self-hosted model is never a fallback behind a hosted one', () => {
  // What apphost sees with the "buildbox local models" account (2026-11-24): the account serves the two llama.cpp
  // models, which the catalogue holds as openai-compatible, standard, $0.
  const LOCAL = DEFAULT_CATALOGUE.filter(
    (entry) => entry.id === 'openai/qwen3.8-27b' || entry.id === 'openai/inkling-2-mini',
  );
  const OLLAMA = OLLAMA_LISTED;
  const isLocal = (id: string): boolean => LOCAL.some((entry) => entry.id === id) || id.startsWith('ollama/');

  it('with Anthropic and Fireworks paying, no default chain names a local model', () => {
    const chains = defaultChains({
      models: [...LISTED, ...LOCAL, ...OLLAMA],
      payable: paidBy('anthropic', 'fireworks', 'openai', 'ollama'),
    });
    // Every job a hosted model can do, the embedder included (Fireworks' Qwen3 Embedding 8B before Ollama's).
    for (const chain of chains)
      for (const entry of chain.entries) expect(isLocal(entry.modelId), entry.modelId).toBe(false);
    expect(ids(chains, 'embedder')).toEqual(['fireworks/qwen3-embedding-8b']);
    // control: with no hosted embedding model listed, the local one does the job
    const noHostedEmbedder = defaultChains({
      models: [...LISTED.filter((entry) => entry.id !== 'fireworks/qwen3-embedding-8b'), ...LOCAL, ...OLLAMA],
      payable: paidBy('anthropic', 'fireworks', 'openai', 'ollama'),
    });
    expect(ids(noHostedEmbedder, 'embedder')).toEqual(['ollama/nomic-embed-text']);
    // The coder chain goes Sonnet, GLM, then STRONG (Opus, Kimi K3): never a local 27B before Opus.
    expect(ids(chains, 'coder')).toEqual([
      'anthropic/claude-sonnet-5-5',
      'fireworks/glm-5p3',
      'anthropic/claude-opus-5-5',
      'fireworks/kimi-k3',
    ]);
    expect(ids(chains, 'reviewer')[0]).toBe('anthropic/claude-haiku-5-5');
  });

  it('control: a deployment with only its own models still gets them (a job is never left empty for it)', () => {
    const chains = defaultChains({ models: [...LOCAL, ...OLLAMA], payable: paidBy('openai', 'ollama') });
    expect(ids(chains, 'coder').length).toBeGreaterThan(0);
    for (const id of ids(chains, 'coder')) expect(isLocal(id), id).toBe(true);
    expect(ids(chains, 'embedder')).toEqual(['ollama/nomic-embed-text']);
  });

  it('control: a hosted model with a real price is never treated as self-hosted', () => {
    const priced = LOCAL.map((entry): CatalogueEntry => {
      if (entry.price === null) throw new Error(`${entry.id} has no price`);
      return { ...entry, price: { ...entry.price, inputPerMTok: 0.1 } };
    });
    const chains = defaultChains({
      models: [...LISTED, ...priced],
      payable: paidBy('anthropic', 'fireworks', 'openai'),
    });
    expect(ids(chains, 'coder').some((id) => priced.some((entry) => entry.id === id))).toBe(true);
  });
});

describe('walkChain: an entry that cannot run is skipped and said', () => {
  const usable = catalogueOf(LISTED);
  const known = catalogueOf();
  const entries = [
    { modelId: 'openai/gpt-5' },
    { modelId: 'fireworks/kimi-k2' },
    { modelId: 'anthropic/claude-sonnet-5-5' },
  ];
  const unpaid = (modelId: string): string | null => (paidBy('anthropic')(modelId) ? null : 'no-account');

  it('records a no-account hop and a not-listed hop, and the payable model answers in its own tier', () => {
    const everything = catalogueOf([...LISTED, ...DEFAULT_CATALOGUE.filter((e) => e.vendor === 'openai-compatible')]);
    const walk = walkChain(entries, everything, { now: NOW, unpaid, known });
    expect(walk?.tier).toBe('standard');
    expect(walk?.candidates.map((c) => c.modelId)).toEqual(['anthropic/claude-sonnet-5-5']);
    expect(walk?.skipped).toEqual([
      {
        modelId: 'openai/gpt-5',
        accountId: null,
        tier: 'strong',
        trigger: 'account-unavailable',
        detail: 'no-account',
        at: NOW,
      },
      {
        modelId: 'fireworks/kimi-k2',
        accountId: null,
        tier: 'strong',
        trigger: 'not-listed',
        detail: 'its vendor no longer lists it',
        at: NOW,
      },
    ]);
    // Control: without the account check the unpaid model is the primary and pins the tier.
    const blind = walkChain(entries, everything, { now: NOW, known });
    expect(blind?.candidates[0]?.modelId).toBe('openai/gpt-5');
    expect(blind?.tier).toBe('strong');
  });

  it('a retired entry is never silent, even with no `known` catalogue to name its tier', () => {
    const walk = walkChain([{ modelId: 'fireworks/kimi-k2' }, { modelId: 'anthropic/claude-sonnet-5-5' }], usable, {
      now: NOW,
    });
    expect(walk?.skipped.map((hop) => hop.trigger)).toEqual(['not-listed']);
  });
});
