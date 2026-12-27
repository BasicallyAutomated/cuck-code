import { describe, expect, it } from 'vitest';
import {
  catalogueOf,
  chainFor,
  compareTiers,
  costOf,
  DEFAULT_CATALOGUE,
  DEFAULT_CHAINS,
  dropOneTier,
  escalate,
  nextStrongerTier,
  ROLES,
  TIERS,
  walkChain,
  type CatalogueEntry,
} from '@cuckcode/model-routing';
import { OLLAMA_CODER } from './ollama-listed.ts';

const NOW = '2026-11-12T10:00:00.000Z';
const catalogue = catalogueOf();

describe('A1c.1 tiers', () => {
  it('orders weakest to strongest', () => {
    expect(TIERS).toEqual(['fast', 'standard', 'strong', 'frontier']);
    expect(compareTiers('fast', 'strong')).toBeLessThan(0);
    expect(compareTiers('frontier', 'standard')).toBeGreaterThan(0);
  });

  it('escalates exactly one tier', () => {
    expect(nextStrongerTier('fast')).toBe('standard');
    expect(nextStrongerTier('standard')).toBe('strong');
  });

  it('Frontier is unreachable except through its three ways in', () => {
    expect(nextStrongerTier('strong')).toBeNull();
    for (const entry of ['person', 'strong-failed-twice', 'large-plan'] as const) {
      expect(nextStrongerTier('strong', { frontierEntry: entry })).toBe('frontier');
    }
    expect(nextStrongerTier('frontier', { frontierEntry: 'person' })).toBeNull();
  });

  it('a cap below the next tier refuses the step', () => {
    expect(nextStrongerTier('standard', { cap: 'standard' })).toBeNull();
    expect(nextStrongerTier('fast', { cap: 'standard' })).toBe('standard');
  });

  it('only Standard may drop (to Fast), by a person’s allowance', () => {
    expect(dropOneTier('standard')).toBe('fast');
    expect(dropOneTier('fast')).toBeNull();
    expect(dropOneTier('strong')).toBeNull();
  });
});

describe('A1c.2 catalogue', () => {
  it('covers Anthropic, OpenAI-compatible and Fireworks (an Ollama or local server lists its own models)', () => {
    const vendors = new Set(DEFAULT_CATALOGUE.map((entry) => entry.vendor));
    expect([...vendors].sort()).toEqual(['aimlapi', 'anthropic', 'cloudflare', 'fireworks', 'openai-compatible']);
  });

  it('places every open-weight entry by hand and says so', () => {
    for (const entry of DEFAULT_CATALOGUE) {
      if (entry.vendor === 'fireworks' || entry.vendor === 'ollama' || entry.vendor === 'local') {
        expect(entry.tierSource).toBe('manual');
      }
      if (entry.vendor === 'anthropic') expect(entry.tierSource).toBe('vendor');
    }
  });

  it('prices a call, and names the gap (null) rather than a zero when no price is known', () => {
    const sonnet = catalogue.get('anthropic/claude-sonnet-5-5') as CatalogueEntry;
    // Anthropic's published Sonnet 5.5 price, $2 in and $10 out per million (pricing page, read 2026-12-09)
    expect(costOf(sonnet, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(12, 6);
    const unpriced = catalogue.get('fireworks/kimi-k2') as CatalogueEntry;
    expect(costOf(unpriced, { inputTokens: 10, outputTokens: 10 })).toBeNull();
  });
});

describe('A1c.3 roles and chains', () => {
  it('has a chain for every role, whose models all exist', () => {
    for (const role of ROLES) {
      const chain = chainFor(DEFAULT_CHAINS, role);
      expect(chain, role).not.toBeNull();
      for (const entry of chain?.entries ?? []) expect(catalogue.has(entry.modelId), entry.modelId).toBe(true);
    }
  });

  it('a feature key’s own chain beats its role’s', () => {
    const own = { role: 'coder', featureKey: 'invoice.read', entries: [{ modelId: 'ollama/llama3.2' }] } as const;
    expect(chainFor([...DEFAULT_CHAINS, own], 'coder', 'invoice.read')).toBe(own);
    expect(chainFor([...DEFAULT_CHAINS, own], 'coder', 'other')?.featureKey).toBeNull();
  });

  it('the embedder role reads only models that embed', () => {
    const chain = chainFor(DEFAULT_CHAINS, 'embedder');
    for (const entry of chain?.entries ?? [])
      expect(catalogue.get(entry.modelId)?.capabilities).toContain('embeddings');
  });
});

describe('A1c.4 fallback, capability skip, escalation, hops', () => {
  // An Ollama server's coder, as its account lists it (DEFAULT_CATALOGUE holds no Ollama entry).
  const catalogue = catalogueOf([...catalogueOf().values(), OLLAMA_CODER]);
  const entries = [
    { modelId: 'ollama/qwen2.5-coder' }, // standard, tools only
    { modelId: 'anthropic/claude-sonnet-5-5' }, // standard, images
    { modelId: 'anthropic/claude-opus-5-5' }, // strong
  ];

  it('skips a model lacking a needed capability and records the skip as a hop', () => {
    const walk = walkChain(entries, catalogue, { needs: ['images'], now: NOW });
    expect(walk?.candidates[0]?.modelId).toBe('anthropic/claude-sonnet-5-5');
    expect(walk?.skipped).toEqual([
      {
        modelId: 'ollama/qwen2.5-coder',
        accountId: null,
        tier: 'standard',
        trigger: 'missing-capability',
        detail: 'missing images',
        at: NOW,
      },
    ]);
  });

  it('a fallback never changes tier', () => {
    const walk = walkChain(entries, catalogue, { now: NOW });
    expect(walk?.tier).toBe('standard');
    expect(walk?.candidates.map((candidate) => candidate.modelId)).toEqual([
      'ollama/qwen2.5-coder',
      'anthropic/claude-sonnet-5-5',
    ]);
    for (const candidate of walk?.candidates ?? []) expect(candidate.tier).toBe('standard');
  });

  it('escalates to the next stronger model in the chain, one tier at a time', () => {
    const next = escalate(entries, catalogue, 'standard', { now: NOW });
    expect(next?.tier).toBe('strong');
    expect(next?.candidates[0]?.modelId).toBe('anthropic/claude-opus-5-5');
  });

  it('does not jump to Frontier without one of its three ways in', () => {
    const withFrontier = [...entries, { modelId: 'anthropic/claude-fable-5-1' }];
    expect(escalate(withFrontier, catalogue, 'strong', { now: NOW })).toBeNull();
    expect(
      escalate(withFrontier, catalogue, 'strong', { now: NOW, frontierEntry: 'strong-failed-twice' })?.candidates[0]
        ?.modelId,
    ).toBe('anthropic/claude-fable-5-1');
  });

  it('never skips a tier even when the next tier has no entry', () => {
    const skipsStrong = [{ modelId: 'anthropic/claude-sonnet-5-5' }, { modelId: 'anthropic/claude-fable-5-1' }];
    expect(escalate(skipsStrong, catalogue, 'standard', { now: NOW, frontierEntry: 'person' })).toBeNull();
  });

  it('returns null when nothing in the chain can serve the call', () => {
    expect(walkChain([{ modelId: OLLAMA_CODER.id }], catalogue, { needs: ['images'], now: NOW })).toBeNull();
  });
});
