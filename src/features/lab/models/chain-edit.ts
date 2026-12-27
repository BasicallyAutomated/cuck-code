/**
 * The chain editor's pure parts (Lab › Models › Chains by job): what a save sends for an add, a remove, a replace or
 * a move, and which models the picker offers. A save is always the whole list (`PUT /v1/models/chains`); every entry
 * carries the job's own requirements.
 */
import type {
  CatalogueModel,
  ModelChain,
  ModelChainEntry,
  ModelEffortLevel,
  ModelTier,
  ModelVendor,
} from '../../../api/contract/index.ts';

const TIER_ORDER: readonly ModelTier[] = ['frontier', 'strong', 'standard', 'fast'];
export const VENDOR_ORDER: readonly ModelVendor[] = ['anthropic', 'fireworks', 'openai-compatible', 'ollama', 'local'];

/** What an entry is saved as: its model, the job's requirements and its effort when it has one. */
const toEntry = (chain: ModelChain, modelId: string, effort: ModelEffortLevel | null): ModelChainEntry => ({
  modelId,
  requires: [...chain.requires],
  effort,
});
const entriesOf = (chain: ModelChain): ModelChainEntry[] =>
  chain.entries.map((entry) => toEntry(chain, entry.modelId, entry.effort));
const idsOf = (chain: ModelChain): string[] => chain.entries.map((entry) => entry.modelId);

/** The chain with `modelId` added at the end (unchanged when it is already in it); a new entry has the model's default effort. */
export function addEntry(chain: ModelChain, modelId: string): ModelChainEntry[] {
  const kept = entriesOf(chain);
  return idsOf(chain).includes(modelId) ? kept : [...kept, toEntry(chain, modelId, null)];
}

/** The chain without its entry at `index`. */
export function removeEntry(chain: ModelChain, index: number): ModelChainEntry[] {
  return entriesOf(chain).filter((_, at) => at !== index);
}

/** The chain with its entry at `index` replaced by `modelId`, in the same place, keeping the entry's effort. */
export function replaceEntry(chain: ModelChain, index: number, modelId: string): ModelChainEntry[] {
  const ids = idsOf(chain);
  if (ids.some((id, at) => id === modelId && at !== index) || index < 0 || index >= ids.length) return entriesOf(chain);
  return entriesOf(chain).map((entry, at) =>
    at === index ? toEntry(chain, modelId, chain.entries[at]?.effort ?? null) : entry,
  );
}

/** The chain with its entry at `index` moved one place (`by` -1 up, 1 down); unchanged at either end. */
export function moveEntry(chain: ModelChain, index: number, by: -1 | 1): ModelChainEntry[] {
  const entries = entriesOf(chain);
  const a = entries[index];
  const b = entries[index + by];
  if (a === undefined || b === undefined) return entries;
  entries[index] = b;
  entries[index + by] = a;
  return entries;
}

/** The chain with the effort of its entry at `index` set (null: the model's own default). */
export function setEntryEffort(chain: ModelChain, index: number, effort: ModelEffortLevel | null): ModelChainEntry[] {
  return entriesOf(chain).map((entry, at) => (at === index ? { ...entry, effort } : entry));
}

/**
 * The models the picker offers for this chain: listed by their vendor (a retired one is never offered), able to do
 * the job, not already in it (the one being replaced aside). Grouped by vendor in a fixed order; inside a vendor,
 * the ones an account can pay for first, then strongest tier first.
 */
export function pickableModels(
  models: readonly CatalogueModel[],
  chain: ModelChain,
  replacing: string | null = null,
): CatalogueModel[] {
  const inChain = new Set(idsOf(chain).filter((id) => id !== replacing));
  const embeds = chain.requires.includes('embeddings');
  const reranks = chain.requires.includes('rerank');
  return models
    .filter(
      (model) =>
        model.listed &&
        !model.capabilities.includes('decision') &&
        !inChain.has(model.id) &&
        chain.requires.every((need) => model.capabilities.includes(need)) &&
        model.capabilities.includes('embeddings') === embeds &&
        model.capabilities.includes('rerank') === reranks,
    )
    .sort(
      (a, b) =>
        VENDOR_ORDER.indexOf(a.vendor) - VENDOR_ORDER.indexOf(b.vendor) ||
        Number(b.available) - Number(a.available) ||
        TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) ||
        a.displayName.localeCompare(b.displayName),
    );
}
