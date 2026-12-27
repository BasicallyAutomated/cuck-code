/**
 * The Embedder's and Reranker's models are in the catalogue (2026-11-25: Lab › Models showed no embedder he
 * could pay for, while knowledge embedded with Fireworks' Qwen3 Embedding 8B and a local server served the same model).
 * Each check has a control: an embedding or rerank model never does a chat's job, and a chat model never theirs.
 */
import { describe, expect, it } from 'vitest';
import {
  catalogueOf,
  DEFAULT_CATALOGUE,
  defaultChains,
  isServiceModel,
  servicePrice,
  validateLadder,
  vendorOfModel,
  type Chain,
  type Role,
} from '@cuckcode/model-routing';

const ids = (chains: readonly Chain[], role: Role): string[] =>
  chains.find((chain) => chain.role === role)?.entries.map((entry) => entry.modelId) ?? [];
const byId = (id: string) => DEFAULT_CATALOGUE.find((entry) => entry.id === id);

describe('the embedding and rerank models', () => {
  it('lists them with their capabilities, sizes and prices', () => {
    expect(byId('fireworks/qwen3-embedding-8b')).toMatchObject({
      vendorModel: 'accounts/fireworks/models/qwen3-embedding-8b',
      capabilities: ['embeddings'],
      embeddingDimensions: 4096,
      price: { inputPerMTok: 0.1, outputPerMTok: 0 },
    });
    expect(byId('openai/qwen3-embedding-8b')).toMatchObject({
      vendor: 'openai-compatible',
      vendorModel: 'qwen3-embedding-8b',
      capabilities: ['embeddings'],
      embeddingDimensions: 4096,
      price: { inputPerMTok: 0, outputPerMTok: 0 },
    });
    expect(byId('fireworks/qwen3-reranker-8b')).toMatchObject({
      capabilities: ['rerank'],
      price: { inputPerMTok: 0.2 },
    });
    expect(byId('openai/qwen3-reranker-0.6b')).toMatchObject({
      vendorModel: 'qwen3-reranker-0.6b',
      capabilities: ['rerank'],
      price: { inputPerMTok: 0, outputPerMTok: 0 },
    });
    // the ledger prices knowledge's calls by the vendor's model name
    expect(servicePrice('accounts/fireworks/models/qwen3-embedding-8b')?.id).toBe('fireworks/qwen3-embedding-8b');
    expect(servicePrice('qwen3-embedding-8b')?.id).toBe('openai/qwen3-embedding-8b');
    expect(isServiceModel(byId('openai/qwen3-reranker-0.6b') ?? { capabilities: [] })).toBe(true);
    // control: a chat model is not one
    expect(isServiceModel(byId('anthropic/claude-haiku-5-5') ?? { capabilities: ['embeddings'] })).toBe(false);
  });

  it('a Fireworks key gives the Embedder and the Reranker their default, and no chat job either', () => {
    const chains = defaultChains({
      models: DEFAULT_CATALOGUE,
      payable: (modelId) => vendorOfModel(modelId) === 'fireworks',
    });
    expect(ids(chains, 'embedder')).toEqual(['fireworks/qwen3-embedding-8b']);
    expect(ids(chains, 'reranker')).toEqual(['fireworks/qwen3-reranker-8b']);
    for (const role of ['planner', 'coder', 'reviewer', 'extractor', 'summariser', 'vision', 'fast'] as const)
      for (const id of ids(chains, role))
        expect(isServiceModel(byId(id) ?? { capabilities: [] }), `${role}: ${id}`).toBe(false);
  });

  it('with only the local server, its embedder and reranker do the jobs (nothing hosted can)', () => {
    const local = new Set(['openai/qwen3-embedding-8b', 'openai/qwen3-reranker-0.6b', 'openai/qwen3.8-27b']);
    const chains = defaultChains({ models: DEFAULT_CATALOGUE, payable: (modelId) => local.has(modelId) });
    expect(ids(chains, 'embedder')).toEqual(['openai/qwen3-embedding-8b']);
    expect(ids(chains, 'reranker')).toEqual(['openai/qwen3-reranker-0.6b']);
    // control: the chat model never lands in either
    expect(ids(chains, 'embedder')).not.toContain('openai/qwen3.8-27b');
  });

  it('a ladder entry refuses an embedding or rerank model', () => {
    const entry = (modelId: string) => ({ id: 'x', modelId, effort: 'low' as const, description: 'd', examples: [] });
    const catalogue = catalogueOf(DEFAULT_CATALOGUE);
    expect(validateLadder([entry('openai/qwen3-embedding-8b')], catalogue).map((p) => p.field)).toContain('modelId');
    expect(validateLadder([entry('fireworks/qwen3-reranker-8b')], catalogue).map((p) => p.field)).toContain('modelId');
    // control
    expect(validateLadder([entry('anthropic/claude-haiku-5-5')], catalogue)).toEqual([]);
  });
});
