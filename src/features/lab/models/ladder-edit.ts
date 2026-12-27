/**
 * The ladder editor's pure parts (Lab › Models, A2.39): a board move applied to the list, the order warnings (a
 * weaker tier after a stronger one, the rule the server refuses too), and a fresh id for a new entry.
 */
import {
  MODEL_LADDER_ID,
  MODEL_LADDER_LIMITS,
  type CatalogueModel,
  type ModelLadderEntry,
  type ModelTier,
} from '../../../api/contract/index.ts';

const RANK: Readonly<Record<ModelTier, number>> = { fast: 0, standard: 1, strong: 2, frontier: 3 };

/** The most entries a list holds (the contract's limit, which the request schema enforces). */
export const LADDER_MAX_ENTRIES = MODEL_LADDER_LIMITS.entries;

/** An id the server takes: lowercase letters, digits and dashes, at most `MODEL_LADDER_LIMITS.idLength`. */
export const validEntryId = (id: string): boolean =>
  MODEL_LADDER_ID.test(id) && id.length <= MODEL_LADDER_LIMITS.idLength;

/** The examples as they are saved: trimmed, the empty ones dropped (the server refuses an empty example). */
export const cleanExamples = (examples: readonly string[]): readonly string[] =>
  examples.map((example) => example.trim()).filter((example) => example !== '');

/** A model an entry may run: not a decision model, nor an embedding or rerank one (the server refuses those). */
export const runsTasks = (model: CatalogueModel): boolean =>
  !model.capabilities.some(
    (capability) => capability === 'decision' || capability === 'embeddings' || capability === 'rerank',
  );

const FIELDS = ['entries', 'id', 'modelId', 'effort', 'description', 'examples'] as const;
export type LadderField = (typeof FIELDS)[number];

/** What a refused save names: the entry (its 0-based place in the list sent, or null for the list) and the field. */
export interface LadderSaveProblem {
  readonly index: number | null;
  readonly field: LadderField;
}

const isField = (value: string | undefined): value is LadderField => FIELDS.some((field) => field === value);

/**
 * The entry and field a refused save names, from the server's message: its request schema's
 * (`Invalid body: entries.2.description: too_big`) or its own check's (`Entry 3 (description): …`). Null when the
 * message names neither.
 */
export function ladderSaveProblem(message: string): LadderSaveProblem | null {
  const schema = /\bentries(?:\.(\d+)(?:\.([A-Za-z]+)(?:\.\d+)?)?)?:/.exec(message);
  if (schema !== null) {
    const field = schema[2] ?? 'entries';
    return isField(field) ? { index: schema[1] === undefined ? null : Number(schema[1]), field } : null;
  }
  const own = /^Entry (\d+) \(([A-Za-z]+)\)/.exec(message);
  return own !== null && isField(own[2]) ? { index: Number(own[1]) - 1, field: own[2] } : null;
}

/** The list after a board move (the item, the place it went to in the one column). */
export function moveEntry(
  entries: readonly ModelLadderEntry[],
  itemId: string,
  toIndex: number,
): readonly ModelLadderEntry[] {
  const moving = entries.find((entry) => entry.id === itemId);
  if (moving === undefined) return entries;
  const rest = entries.filter((entry) => entry.id !== itemId);
  const at = Math.max(0, Math.min(toIndex, rest.length));
  return [...rest.slice(0, at), moving, ...rest.slice(at)];
}

/** For each entry out of order, its index and its tier (the warning the card shows). */
export function orderWarnings(
  entries: readonly ModelLadderEntry[],
  models: readonly CatalogueModel[],
): ReadonlyMap<number, ModelTier> {
  const tierOf = new Map(models.map((model) => [model.id, model.tier]));
  const warnings = new Map<number, ModelTier>();
  let strongest = -1;
  entries.forEach((entry, index) => {
    const tier = tierOf.get(entry.modelId);
    if (tier === undefined) return;
    if (RANK[tier] < strongest) warnings.set(index, tier);
    strongest = Math.max(strongest, RANK[tier]);
  });
  return warnings;
}

/** An id for a new entry from its model and effort (`sonnet-high`), made unique in the list. */
export function newEntryId(entries: readonly ModelLadderEntry[], modelId: string, effort: string): string {
  const name = (modelId.split('/').at(-1) ?? 'model').replace(/^claude-/, '').split('-')[0] ?? 'model';
  const base = `${name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'model'}-${effort}`.slice(0, 36);
  const taken = new Set(entries.map((entry) => entry.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${String(n)}`)) return `${base}-${String(n)}`;
}
