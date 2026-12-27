/**
 * The pure part of Settings › Personalization › Reviewer model: what a save sends when the person picks the reviewer
 * chain's FIRST model or its effort. The rest of the chain stays as it was (a model picked from further down moves up).
 */
import type { ModelChain, ModelChainEntry, ModelEffortLevel } from '../../../api/contract/index.ts';

const keep = (chain: ModelChain, entry: ModelChain['entries'][number]): ModelChainEntry => ({
  modelId: entry.modelId,
  requires: [...chain.requires],
  effort: entry.effort,
});

/** The chain with `modelId` first (moved up when it is already in it, else added) and `effort` on that entry. */
export function withFirstModel(chain: ModelChain, modelId: string, effort: ModelEffortLevel | null): ModelChainEntry[] {
  const rest = chain.entries.filter((entry) => entry.modelId !== modelId).map((entry) => keep(chain, entry));
  return [{ modelId, requires: [...chain.requires], effort }, ...rest];
}

/** The chain with the first entry's effort set (null: the model's default). */
export function withFirstEffort(chain: ModelChain, effort: ModelEffortLevel | null): ModelChainEntry[] {
  return chain.entries.map((entry, index) => (index === 0 ? { ...keep(chain, entry), effort } : keep(chain, entry)));
}
