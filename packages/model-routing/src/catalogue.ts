/**
 * The model catalogue: capabilities, prices and tiers, for Anthropic, OpenAI-compatible hosts, Fireworks, and
 * Ollama or local models (A1c.2). Anthropic entries are tiered by the vendor's family; open-weight entries are placed
 * BY HAND and marked `tierSource: 'manual'` because the benchmark set that would place them is a later line (A0.8).
 * Prices are effective-dated; an entry with no price known carries null and the ledger names the gap (never a zero).
 */
import type { CatalogueEntry, Capability, ModelPrice, Tier, VendorKind } from './types.ts';

// A full ISO timestamp: the catalogue's wire schema (src/api/worker/http/models.ts) refuses a bare date, which
// made every `listModelCatalogue` call fail its response check (overnight 2026-11-19).
const EFFECTIVE = '2026-01-01T00:00:00.000Z';

const price = (
  inputPerMTok: number,
  outputPerMTok: number,
  cacheRead: number | null = null,
  cacheWrite: number | null = null,
): ModelPrice => ({
  currency: 'USD',
  inputPerMTok,
  outputPerMTok,
  cacheReadPerMTok: cacheRead,
  cacheWritePerMTok: cacheWrite,
  effectiveFrom: EFFECTIVE,
});

/** A named mode of a local llama-server (same alias, another quant and context): $0, tools + reasoning, standard. */
const localMode = (id: string, vendorModel: string, displayName: string, contextTokens: number): CatalogueEntry => ({
  id,
  vendor: 'openai-compatible',
  vendorModel,
  displayName,
  tier: 'standard',
  tierSource: 'manual',
  // Both local models have their vision encoder on (2026-11-26; buildbox's
  // `qwen` launcher starts the 256K vision mode). A launch that falls back to a no-vision mode refuses images.
  capabilities: ['tools', 'images', 'reasoning'],
  contextTokens,
  // The owner's own server stops a reply only when the window is full: it may write up to all of it (2026-11-27:
  //; a thinking model reasons inside its output, and 16,384 cut its plans short).
  maxOutputTokens: contextTokens,
  price: price(0, 0),
});

/** A decision model: fast tier, answers choices only (`decision`), no output tokens to price. */
const decision = (
  id: string,
  vendor: VendorKind,
  vendorModel: string,
  displayName: string,
  contextTokens: number,
  modelPrice: ModelPrice,
): CatalogueEntry => ({
  id,
  vendor,
  vendorModel,
  displayName,
  tier: 'fast',
  tierSource: 'manual',
  capabilities: ['decision'],
  contextTokens,
  maxOutputTokens: 0,
  price: modelPrice,
});

/**
 * Fireworks' published serverless prices (standard tier; input / cached input / output per million tokens), read
 * 2026-11-25 from https://docs.fireworks.ai/serverless/pricing (GLM 5.3's matches AutoHUB's price table, read there
 * 2026-10-03). Fireworks charges nothing to write its cache and reports no write tokens, so cache writes are $0.
 * A model Fireworks lists that the shipped catalogue does not name (HY4 Flash, which the supervisor ran on) takes its
 * price from here too (`publishedPrice`, read by the live catalogue): it is priced the moment it is listed.
 */
export const FIREWORKS_PRICES: Readonly<Record<string, readonly [input: number, cached: number, output: number]>> = {
  'accounts/fireworks/models/glm-5p3': [1.4, 0.26, 4.4],
  'accounts/fireworks/models/glm-5p3-flash': [0.15, 0.03, 0.5],
  'accounts/fireworks/models/hy4-flash': [0.07, 0.003, 0.281],
  'accounts/fireworks/models/kimi-k3': [3, 0.3, 15],
  'accounts/fireworks/models/kimi-k3p1-pro': [2, 0.2, 10],
  'accounts/fireworks/models/deepseek-v4p1-flash': [0.3, 0.006, 1.2],
  'accounts/fireworks/models/minimax-m3': [0.3, 0.06, 1.2],
  'accounts/fireworks/models/qwen3p8-max': [2, 0.25, 6],
  'accounts/fireworks/models/ember-1': [3, 0.3, 15],
};

function fireworksPrice(vendorModel: string): ModelPrice | null {
  const rate = FIREWORKS_PRICES[vendorModel];
  return rate === undefined ? null : price(rate[0], rate[2], rate[1], 0);
}

/**
 * Anthropic's published prices (input / output / cache read / 5-minute cache write, per million tokens, first-party
 * API, global routing), keyed by the id the API takes. Read 2026-12-09 from
 * https://platform.claude.com/docs/en/about-claude/pricing (the branch's 2026-12-02 reading re-checked line by line:
 * unchanged). The catalogue had carried the previous generation's rates (Opus 5.5 at $15 / $75: 3.75x too high;
 * Sonnet 5.5 1.5x; Haiku 5.5 10x; Fable 5.1 and 5.2 at $30 / $150), so every billed call the app priced itself read
 * high (spend tripwire research, 2026-12-02). Cache reads are 0.1x input, but 0.05x on Opus and Sonnet 5.5 and
 * 0.025x on Fable 5.1 and 5.2; a 5-minute cache write is 1.25x input and a 1-hour one 2x, on every model.
 * Haiku 5.5's prompts over 100,000 tokens and `inference_geo: "us"` have their own prices (`ANTHROPIC_LONG_PROMPT_PRICES`,
 * `US_INFERENCE_FACTOR`, read by `costOf`). Retired models are left out.
 * A model Anthropic lists that the shipped catalogue does not name is priced from here too (`publishedPrice`).
 */
export const ANTHROPIC_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-2': price(8, 40, 0.2, 10),
  'claude-fable-5-1': price(10, 50, 0.25, 12.5),
  'claude-fable-5': price(10, 50, 1, 12.5),
  // Opus 5.6 and Sonnet 5.6 (released 2026-12-21; platform.claude.com pricing, read 2026-12-21): the 5.5 prices.
  'claude-opus-5-6': price(4, 20, 0.2, 5),
  'claude-opus-5-5': price(4, 20, 0.2, 5),
  'claude-opus-5': price(5, 25, 0.5, 6.25),
  'claude-opus-4-8': price(5, 25, 0.5, 6.25),
  'claude-opus-4-7': price(5, 25, 0.5, 6.25),
  'claude-opus-4-6': price(5, 25, 0.5, 6.25),
  'claude-opus-4-5': price(5, 25, 0.5, 6.25),
  'claude-sonnet-5-6': price(2, 10, 0.1, 2.5),
  'claude-sonnet-5-5': price(2, 10, 0.1, 2.5),
  'claude-sonnet-5': price(2, 10, 0.2, 2.5),
  'claude-sonnet-4-6': price(3, 15, 0.3, 3.75),
  'claude-haiku-5-5': price(0.1, 0.5, 0.01, 0.125),
  'claude-haiku-4-5': price(1, 5, 0.1, 1.25),
};

/**
 * Anthropic models priced by prompt length, read 2026-12-15 from https://platform.claude.com/docs/en/about-claude/pricing
 * (Long context pricing): "Claude Haiku 5.5 is priced by prompt length: a request whose prompt is over 100,000 tokens
 * pays higher prices. A request's prompt length counts all of its input tokens, including cache reads and cache
 * writes." Its row "for prompts over 100,000 tokens": $0.50 input, $0.625 5-minute write, $1 1-hour write (2x input),
 * $0.05 cache hit, $2.50 output. Every other current model is one price across its whole context window.
 */
export const ANTHROPIC_LONG_PROMPT_PRICES: Readonly<
  Record<string, { readonly overPromptTokens: number; readonly price: ModelPrice }>
> = {
  'claude-haiku-5-5': { overPromptTokens: 100_000, price: price(0.5, 2.5, 0.05, 0.625) },
};

/**
 * US-only inference (`inference_geo: "us"`, reported back as `usage.inference_geo`), same page (Data residency
 * pricing): "For Claude 4.6 and later models ... incurs a 1.1x multiplier on all token pricing categories, including
 * input tokens, output tokens, cache writes, and cache reads. On Claude Haiku 5.5, the multiplier also applies to the
 * higher prices for prompts over 100,000 tokens." Earlier models refuse the parameter (a 400), so a call that reports
 * "us" ran on a model it applies to. Global (the default) is the standard price.
 */
export const US_INFERENCE_FACTOR = 1.1;

/** A shipped Anthropic entry's price: the published one, which must exist (a typo would otherwise ship unpriced). */
function anthropicPrice(vendorModel: string): ModelPrice {
  const published = ANTHROPIC_PRICES[vendorModel];
  if (published === undefined) throw new Error(`no published Anthropic price for ${vendorModel}`);
  return published;
}

/** The vendor's published price for a model it lists, or null (the ledger then names the gap). */
export function publishedPrice(vendor: VendorKind, vendorModel: string): ModelPrice | null {
  if (vendor === 'fireworks') return fireworksPrice(vendorModel);
  return vendor === 'anthropic' ? (ANTHROPIC_PRICES[vendorModel] ?? null) : null;
}

/**
 * The shipped models with no known price, each with why. Every shipped entry either has a price or is named here
 * (tests/unit/model-routing/prices.test.ts), so an unpriced model is a decision someone wrote down, never an omission;
 * its calls still record cost null with `no price for <id>` (counted as a cost gap, never a zero).
 */
export const UNPRICED_MODELS: Readonly<Record<string, string>> = {
  'fireworks/qwen3-coder': "not on Fireworks' serverless price list (on-demand deployment only: GPU time, not tokens)",
  'fireworks/kimi-k2': "not on Fireworks' serverless price list (on-demand deployment only: GPU time, not tokens)",
};

interface Seed {
  readonly id: string;
  readonly vendor: VendorKind;
  readonly vendorModel: string;
  readonly displayName: string;
  readonly tier: Tier;
  readonly tierSource: CatalogueEntry['tierSource'];
  readonly capabilities: readonly Capability[];
  readonly contextTokens: number;
  readonly maxOutputTokens: number;
  readonly price: ModelPrice | null;
  readonly embeddingDimensions?: number;
}

const FULL: readonly Capability[] = ['tools', 'images', 'documents', 'reasoning', 'prompt-cache'];

/**
 * A model that runs on a machine of the person's own rather than at a hosted vendor: an Ollama or `local` model, or
 * any model priced at exactly $0 in and out (the open-weight entries an OpenAI-compatible account on a llama.cpp
 * server serves). Such a model is in a job's default chain only when no hosted model can do that job
 * (`defaultChains`): it can be slow to start (a cold GPU load) and the machine may be doing the owner's own work, so
 * it is chosen by name (the picker, a chain row), never reached as a silent fallback behind a hosted model.
 */
export function isSelfHosted(entry: Pick<CatalogueEntry, 'vendor' | 'price'>): boolean {
  if (entry.vendor === 'ollama' || entry.vendor === 'local') return true;
  return entry.price !== null && entry.price.inputPerMTok === 0 && entry.price.outputPerMTok === 0;
}

/** The shipped catalogue. A deployment may add or override entries (`mergeCatalogue`). */
export const DEFAULT_CATALOGUE: readonly CatalogueEntry[] = [
  {
    id: 'anthropic/claude-haiku-5-5',
    vendor: 'anthropic',
    vendorModel: 'claude-haiku-5-5',
    displayName: 'Claude Haiku 5.5',
    tier: 'fast',
    tierSource: 'vendor',
    capabilities: ['tools', 'images', 'documents', 'prompt-cache'],
    contextTokens: 200_000,
    maxOutputTokens: 8192,
    price: anthropicPrice('claude-haiku-5-5'),
  },
  {
    id: 'anthropic/claude-sonnet-5-5',
    vendor: 'anthropic',
    vendorModel: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    tier: 'standard',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 200_000,
    maxOutputTokens: 16_384,
    price: anthropicPrice('claude-sonnet-5-5'),
  },
  {
    id: 'anthropic/claude-opus-5-5',
    vendor: 'anthropic',
    vendorModel: 'claude-opus-5-5',
    displayName: 'Claude Opus 5.5',
    tier: 'strong',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 200_000,
    maxOutputTokens: 32_000,
    price: anthropicPrice('claude-opus-5-5'),
  },
  {
    id: 'anthropic/claude-sonnet-5-6',
    vendor: 'anthropic',
    vendorModel: 'claude-sonnet-5-6',
    displayName: 'Claude Sonnet 5.6',
    tier: 'standard',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    price: anthropicPrice('claude-sonnet-5-6'),
  },
  {
    id: 'anthropic/claude-opus-5-6',
    vendor: 'anthropic',
    vendorModel: 'claude-opus-5-6',
    displayName: 'Claude Opus 5.6',
    tier: 'strong',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    price: anthropicPrice('claude-opus-5-6'),
  },
  {
    id: 'anthropic/claude-fable-5-1',
    vendor: 'anthropic',
    vendorModel: 'claude-fable-5-1',
    displayName: 'Claude Fable 5.1',
    tier: 'frontier',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 200_000,
    maxOutputTokens: 32_000,
    price: anthropicPrice('claude-fable-5-1'),
  },
  {
    id: 'anthropic/claude-fable-5-2',
    vendor: 'anthropic',
    vendorModel: 'claude-fable-5-2',
    displayName: 'Claude Fable 5.2',
    tier: 'frontier',
    tierSource: 'vendor',
    capabilities: FULL,
    contextTokens: 1_000_000,
    maxOutputTokens: 128_000,
    price: anthropicPrice('claude-fable-5-2'),
  },
  {
    id: 'openai/gpt-5',
    vendor: 'openai-compatible',
    vendorModel: 'gpt-5',
    displayName: 'GPT-5',
    tier: 'strong',
    tierSource: 'vendor',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 400_000,
    maxOutputTokens: 32_000,
    price: price(1.25, 10, 0.125),
  },
  {
    id: 'openai/gpt-5-mini',
    vendor: 'openai-compatible',
    vendorModel: 'gpt-5-mini',
    displayName: 'GPT-5 mini',
    tier: 'standard',
    tierSource: 'vendor',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 400_000,
    maxOutputTokens: 16_384,
    price: price(0.25, 2, 0.025),
  },
  {
    id: 'openai/text-embedding-3-small',
    vendor: 'openai-compatible',
    vendorModel: 'text-embedding-3-small',
    displayName: 'Embedding small',
    tier: 'fast',
    tierSource: 'vendor',
    capabilities: ['embeddings'],
    contextTokens: 8191,
    maxOutputTokens: 0,
    price: price(0.02, 0),
    embeddingDimensions: 1536,
  },
  // Open-weight models on the owner's own llama.cpp server (llama-server's OpenAI-compatible API; an `openai`
  // account whose base URL is that server serves them). Free to run, so priced at zero (never null: a $0 call is a
  // known price). Context is the 256K (262,144 tokens) the server starts with by default since 2026-11-24: both run as
  // UD-Q4_K_XL beside Sampleshop on the 5090 (Qwen q4_0 KV + its built-in MTP head, Inkling q8_0 KV at ubatch 64), the
  // winner of the 256K fit and quality comparison. Vision is left out because that mode loads no vision encoder. Both
  // placed `standard` by hand until the benchmark places them: a real OpenAI key never gets them in its default chains
  // (its standard model is GPT-5 mini, and OpenAI's own list does not name these, so `usableCatalogue` drops them there).
  {
    id: 'openai/qwen3.8-27b',
    vendor: 'openai-compatible',
    vendorModel: 'qwen3.8-27b',
    displayName: 'Qwen3.8 27B (local)',
    tier: 'standard',
    tierSource: 'manual',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 262_144,
    maxOutputTokens: 262_144, // the whole window: see `localMode`
    price: price(0, 0),
  },
  // Kept while a live account still names it ("buildbox local models" serves it, 2026-12-13); its 128K and Q4 modes
  // are gone (the GPU fleet serves no Inkling).
  {
    id: 'openai/inkling-2-mini',
    vendor: 'openai-compatible',
    vendorModel: 'inkling-2-mini',
    displayName: 'Inkling 2 Mini (local)',
    tier: 'standard',
    tierSource: 'manual',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 262_144,
    maxOutputTokens: 262_144, // the whole window: see `localMode`
    price: price(0, 0),
  },
  // The GPU fleet's named modes (2026-12-13): the fleet's
  // OpenAI-compatible gateway serves each under its own name (the vendorModel), loading it on a free GPU at the first
  // call (a cold start is said on the turn: server/core/llm/providers/openai.ts › fleet loading lines). All have tools,
  // vision and streaming. The plain `qwen3.8-27b` above is the gateway's 256K mode (its alias -256k).
  localMode('openai/qwen3.8-27b-128k', 'qwen3.8-27b-128k', 'Qwen3.8 27B (local, 128K)', 131_072),
  localMode('openai/qwen3.8-27b-75k', 'qwen3.8-27b-75k', 'Qwen3.8 27B (local, 75K)', 76_800),
  localMode('openai/qwen3.8-27b-25k', 'qwen3.8-27b-25k', 'Qwen3.8 27B (local, 25K)', 25_600),
  // The same loaded Qwen 27B on its own slot (buildbox's gateway pins it to slot 1), so a reviewer, router or supervisor
  // call never pushes the coding agent's cached prompt out (measured 2026-11-25: the agent's next call still 0.2 s).
  localMode('openai/qwen3.8-27b-utility', 'qwen3.8-27b-utility', 'Qwen3.8 27B utility (local, own slot)', 262_144),
  // Qwen 4 35B-A3B (mixture of experts, 3B active): 256K by default (its alias -256k), and a 128K and a 1M mode.
  localMode('openai/qwen4-35b-a3b', 'qwen4-35b-a3b', 'Qwen4 35B-A3B (local, 256K)', 262_144),
  localMode('openai/qwen4-35b-a3b-128k', 'qwen4-35b-a3b-128k', 'Qwen4 35B-A3B (local, 128K)', 131_072),
  localMode('openai/qwen4-35b-a3b-1m', 'qwen4-35b-a3b-1m', 'Qwen4 35B-A3B (local, 1M)', 1_048_576),
  {
    id: 'fireworks/glm-5p3',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/glm-5p3',
    displayName: 'GLM 5.3 (Fireworks)',
    tier: 'standard',
    tierSource: 'manual',
    capabilities: ['tools', 'reasoning'],
    contextTokens: 200_000,
    maxOutputTokens: 16_384,
    // Fireworks' serverless price list (FIREWORKS_PRICES above): it ran 2.49M input tokens unpriced (review 2026-11-25).
    price: fireworksPrice('accounts/fireworks/models/glm-5p3'),
  },
  {
    // The cheap, fast GLM (2026-11-23: the benchmark's model when speed matters more than price). Fireworks lists
    // it at $0.15 / $0.03 cached / $0.50 per million tokens and a 1M-token context; tools and reasoning as GLM 5.3.
    // Unlike GLM 5.3 it reads images (Fireworks lists supports_image_input: true; a red PNG answered "Red", 2026-12-03).
    id: 'fireworks/glm-5p3-flash',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/glm-5p3-flash',
    displayName: 'GLM 5.3 Flash (Fireworks)',
    tier: 'fast',
    tierSource: 'manual',
    capabilities: ['tools', 'reasoning', 'images'],
    contextTokens: 1_048_576,
    maxOutputTokens: 16_384,
    price: fireworksPrice('accounts/fireworks/models/glm-5p3-flash'),
  },
  {
    id: 'fireworks/qwen3-coder',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/qwen3-coder-480b-a35b-instruct',
    displayName: 'Qwen3 Coder (Fireworks)',
    tier: 'standard',
    tierSource: 'manual',
    capabilities: ['tools'],
    contextTokens: 262_144,
    maxOutputTokens: 16_384,
    price: null,
  },
  {
    id: 'fireworks/kimi-k2',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/kimi-k2-instruct',
    displayName: 'Kimi K2 (Fireworks)',
    tier: 'strong',
    tierSource: 'manual',
    capabilities: ['tools', 'reasoning'],
    contextTokens: 131_072,
    maxOutputTokens: 16_384,
    price: null,
  },
  {
    id: 'fireworks/kimi-k3',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/kimi-k3',
    displayName: 'Kimi K3 (Fireworks)',
    tier: 'strong',
    tierSource: 'manual',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 1_048_576,
    maxOutputTokens: 16_384,
    price: fireworksPrice('accounts/fireworks/models/kimi-k3'),
  },
  {
    id: 'fireworks/kimi-k3p1-pro',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/kimi-k3p1-pro',
    displayName: 'Kimi K3.1 Pro (Fireworks)',
    tier: 'frontier',
    tierSource: 'manual',
    capabilities: ['tools', 'images', 'reasoning'],
    contextTokens: 1_048_576,
    maxOutputTokens: 16_384,
    price: fireworksPrice('accounts/fireworks/models/kimi-k3p1-pro'),
  },
  // The embedder and the reranker: the Embedder and Reranker jobs' models (Lab › Models), which knowledge and memory
  // use (docs/architecture/knowledge-index.md › The embedder and the reranker). Fireworks' prices are the vendor's
  // model pages, read 2026-11-25: qwen3-embedding-8b "$0.10 Per 1M Tokens (input/cached input/output)",
  // qwen3-reranker-8b "$0.20 Per 1M Tokens"; both list a 40,960-token context. The local two are the owner's own
  // gateway (an OpenAI-compatible account whose base URL is it serves them): `POST /v1/embeddings` (4096
  // dimensions, last-token pooling) and `POST /v1/rerank`, free to run.
  {
    id: 'fireworks/qwen3-embedding-8b',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/qwen3-embedding-8b',
    displayName: 'Qwen3 Embedding 8B (Fireworks)',
    tier: 'fast',
    tierSource: 'manual',
    capabilities: ['embeddings'],
    contextTokens: 40_960,
    maxOutputTokens: 0,
    price: price(0.1, 0),
    embeddingDimensions: 4096,
  },
  {
    id: 'openai/qwen3-embedding-8b',
    vendor: 'openai-compatible',
    vendorModel: 'qwen3-embedding-8b',
    displayName: 'Qwen3 Embedding 8B (local)',
    tier: 'fast',
    tierSource: 'manual',
    capabilities: ['embeddings'],
    contextTokens: 32_768,
    maxOutputTokens: 0,
    price: price(0, 0),
    embeddingDimensions: 4096,
  },
  {
    id: 'fireworks/qwen3-reranker-8b',
    vendor: 'fireworks',
    vendorModel: 'accounts/fireworks/models/qwen3-reranker-8b',
    displayName: 'Qwen3 Reranker 8B (Fireworks)',
    tier: 'fast',
    tierSource: 'manual',
    capabilities: ['rerank'],
    contextTokens: 40_960,
    maxOutputTokens: 0,
    price: price(0.2, 0),
  },
  {
    id: 'openai/qwen3-reranker-0.6b',
    vendor: 'openai-compatible',
    vendorModel: 'qwen3-reranker-0.6b',
    displayName: 'Qwen3 Reranker 0.6B (local)',
    tier: 'fast',
    tierSource: 'manual',
    capabilities: ['rerank'],
    contextTokens: 32_768,
    maxOutputTokens: 0,
    price: price(0, 0),
  },
  // Decision models (2026-11-24, docs/design/decision-models.md): they answer a fixed list of choices with
  // confidences, never text, so they serve the router and Auto's reviewer only (capability `decision`, no `tools`).
  // Prices are the vendors' per million input tokens; output is not charged. Clef Flash's $0.09 is one secondary source.
  decision('cloudflare/clef', 'cloudflare', 'clef', 'Clef (Cloudflare)', 65_536, price(0.24, 0)),
  decision('cloudflare/clef-flash', 'cloudflare', 'clef-flash', 'Clef Flash (Cloudflare)', 65_536, price(0.09, 0)),
  decision('cloudflare/jev', 'cloudflare', 'typesafe/jev', 'Jev (Cloudflare)', 32_000, price(0.042, 0)),
  decision('aimlapi/jev', 'aimlapi', 'typesafe/jev', 'Jev (AIMLAPI)', 32_000, price(0.042, 0)),
  // A local chat model asked for a choice and a confidence (./decision-chat.ts; 2026-12-21): the fleet's
  // `qwen3.5-9b` deployment on node-small's RTX 2080, 16K context. Below the threshold, or "unsure", the reviewer model answers.
  decision('openai/qwen3.5-9b', 'openai-compatible', 'qwen3.5-9b', 'Qwen3.5 9B (local, decides)', 16_384, price(0, 0)),
] satisfies readonly Seed[];

/**
 * The shipped entry for a vendor's model name or a catalogue id (`accounts/fireworks/models/qwen3-reranker-8b` or
 * `fireworks/qwen3-reranker-8b`), else null (the ledger names the gap: never a zero). Knowledge's embed and rerank
 * calls price through it (A5.40).
 */
export function servicePrice(model: string): CatalogueEntry | null {
  return DEFAULT_CATALOGUE.find((entry) => entry.id === model || entry.vendorModel === model) ?? null;
}

/** An embedding or a rerank model: it does the Embedder or Reranker job only, never a chat, a tool call or a check. */
export const isServiceModel = (entry: Pick<CatalogueEntry, 'capabilities'>): boolean =>
  entry.capabilities.includes('embeddings') || entry.capabilities.includes('rerank');

export type Catalogue = ReadonlyMap<string, CatalogueEntry>;

/**
 * What the vendors themselves list (the engine asks each configured vendor at start and every few hours,
 * server/core/llm/live-catalogue.ts). `entries` are the listed models as catalogue entries (a shipped entry's names,
 * tier, price and capabilities kept, the vendor's own context window taken); `listedVendors` are the vendors whose
 * list was read, so a shipped entry of one of them that the list lacks is a model the account cannot use.
 */
export interface LiveCatalogue {
  readonly entries: readonly CatalogueEntry[];
  readonly listedVendors: ReadonlySet<VendorKind>;
  /** When each listed model was published (ms since the epoch), for "newest first"; absent when the vendor says not. */
  readonly createdAt: ReadonlyMap<string, number>;
}

const EMPTY_LIVE: LiveCatalogue = { entries: [], listedVendors: new Set(), createdAt: new Map() };
let live: LiveCatalogue = EMPTY_LIVE;

/** Replaces the process's live catalogue (null: back to the shipped list only). */
export function setLiveCatalogue(next: LiveCatalogue | null): void {
  live = next ?? EMPTY_LIVE;
}

export function liveCatalogue(): LiveCatalogue {
  return live;
}

/** The shipped entries and the live ones (a listed model's live entry replaces the shipped one with its id). */
export function knownCatalogue(): readonly CatalogueEntry[] {
  return live.entries.length === 0 ? DEFAULT_CATALOGUE : mergeCatalogue(DEFAULT_CATALOGUE, live.entries);
}

/** False for a shipped entry of a vendor whose own list does not have it (a retired or never-enabled model). */
export function isListed(entry: CatalogueEntry, state: LiveCatalogue = live): boolean {
  if (!state.listedVendors.has(entry.vendor)) return true;
  return state.entries.some((listed) => listed.id === entry.id);
}

/** The models a call may be routed to: every known entry but those their vendor no longer lists. */
export function usableCatalogue(): Catalogue {
  return catalogueOf(knownCatalogue().filter((entry) => isListed(entry)));
}

/** By id. With no argument: every known model, the shipped ones and what the vendors list. */
export function catalogueOf(entries: readonly CatalogueEntry[] = knownCatalogue()): Catalogue {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

/** Later entries override earlier ones with the same id (a deployment's additions beat the shipped list). */
export function mergeCatalogue(...lists: readonly (readonly CatalogueEntry[])[]): readonly CatalogueEntry[] {
  const merged = new Map<string, CatalogueEntry>();
  for (const list of lists) for (const entry of list) merged.set(entry.id, entry);
  return [...merged.values()];
}

export const hasCapabilities = (entry: CatalogueEntry, needs: readonly Capability[]): boolean =>
  needs.every((need) => entry.capabilities.includes(need));

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  /**
   * The part of `cacheWriteTokens` written for an hour (Anthropic's `cache_creation.ephemeral_1h_input_tokens`):
   * priced at `CACHE_WRITE_1H_FACTOR` x input, where a 5-minute write is `cacheWritePerMTok`. Claude Code writes
   * its cache for an hour (its own figure for a long reply only matches at that rate).
   */
  readonly cacheWrite1hTokens?: number;
  /**
   * The whole request's prompt (fresh input, cache reads and cache writes) when this usage is only part of it — a later
   * line of a message that books what grew (server/features/engines/claude-stream.ts). Unset: this usage's own input,
   * reads and writes. Decides a long-prompt price (`ANTHROPIC_LONG_PROMPT_PRICES`).
   */
  readonly promptTokens?: number;
  /** Where Anthropic ran it (`usage.inference_geo`): `us` prices at `US_INFERENCE_FACTOR`; unset or `global`: standard. */
  readonly inferenceGeo?: string | null;
}

/** A 1-hour cache write costs this many times the input price, on every Anthropic model. */
export const CACHE_WRITE_1H_FACTOR = 2;

/**
 * What a call cost, or null when the entry has no price: the ledger then records the gap by name, never a zero. Cache
 * tokens price at their own rate when the entry has one, else as plain input. An Anthropic model priced by prompt
 * length takes its long-prompt price over the threshold, and US-only inference is `US_INFERENCE_FACTOR` on top.
 */
export function costOf(entry: CatalogueEntry, usage: Usage): number | null {
  if (entry.price === null) return null;
  const read = usage.cacheReadTokens ?? 0;
  const write = usage.cacheWriteTokens ?? 0;
  const hour = Math.min(usage.cacheWrite1hTokens ?? 0, write);
  const anthropic = entry.vendor === 'anthropic';
  const long = anthropic ? ANTHROPIC_LONG_PROMPT_PRICES[entry.vendorModel] : undefined;
  const prompt = usage.promptTokens ?? usage.inputTokens + read + write;
  const p = long !== undefined && prompt > long.overPromptTokens ? long.price : entry.price;
  const geo = anthropic && usage.inferenceGeo === 'us' ? US_INFERENCE_FACTOR : 1;
  const perM = 1_000_000;
  return (
    (geo *
      (usage.inputTokens * p.inputPerMTok +
        usage.outputTokens * p.outputPerMTok +
        read * (p.cacheReadPerMTok ?? p.inputPerMTok) +
        (write - hour) * (p.cacheWritePerMTok ?? p.inputPerMTok) +
        hour * p.inputPerMTok * CACHE_WRITE_1H_FACTOR)) /
    perM
  );
}
