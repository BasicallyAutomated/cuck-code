import type { CatalogueEntry, ModelPrice } from '@cuckcode/model-routing';

/**
 * What an Ollama server of the person's own lists (its models reach the catalogue from its account's model list, not
 * from DEFAULT_CATALOGUE, which holds no Ollama entry since 2026-12-13: nothing served the old ones).
 */
const FREE: ModelPrice = {
  currency: 'USD',
  inputPerMTok: 0,
  outputPerMTok: 0,
  cacheReadPerMTok: null,
  cacheWritePerMTok: null,
  effectiveFrom: '2026-01-01T00:00:00.000Z',
};

const listed = (
  id: string,
  tier: CatalogueEntry['tier'],
  capabilities: CatalogueEntry['capabilities'],
  contextTokens: number,
  more: Partial<CatalogueEntry> = {},
): CatalogueEntry => ({
  id: `ollama/${id}`,
  vendor: 'ollama',
  vendorModel: id,
  displayName: `${id} (local)`,
  tier,
  tierSource: 'manual',
  capabilities,
  contextTokens,
  maxOutputTokens: 4096,
  price: FREE,
  ...more,
});

/** A standard coder with tools only (no images). */
export const OLLAMA_CODER = listed('qwen2.5-coder', 'standard', ['tools'], 32_768);
export const OLLAMA_LISTED: readonly CatalogueEntry[] = [
  listed('llama3.2', 'fast', ['tools'], 128_000),
  OLLAMA_CODER,
  listed('nomic-embed-text', 'fast', ['embeddings'], 8192, { maxOutputTokens: 0, embeddingDimensions: 768 }),
];
