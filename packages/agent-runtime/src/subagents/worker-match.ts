/**
 * Parent by request (./worker.ts): the forgiving match from the words a parent used for a worker's model ("qwen 3.8",
 * "sonnet", "Kimi K3") to one catalogue model the person can reach. Pure; the host hands it the catalogue with each
 * model's reachability (its accounts and pools, its governance) and returns what this answers from its resolver.
 *
 * The rule, in order:
 *  1. Exact: the words are a model's id, its id without the vendor, its display name or one of its aliases (any case).
 *  2. Family: every word of what was asked is one of the model's words (a word of 4 letters or more may be the start
 *     of one: "sonn" is not a name, "anthro" is), split at letters and digits so "qwen3p8-coder" reads "qwen 3.8
 *     coder" and "claude-sonnet-5-5" reads "claude sonnet 5.5".
 *  3. Version: with a version asked, the family member nearest to it (a tie goes to the newer), and never one a whole
 *     major version or more away ("qwen 3.8" may be Qwen3 Coder; "gpt 9" is not gpt-5-mini: that refuses, with the
 *     family in its near matches). With none asked, the newest.
 *  4. Then the fewest extra words, then the cheaper tier, then the id: the same words always pick the same model.
 *
 * Only reachable models are picked. A family whose every member is unreachable answers `unreachable` (or `blocked`
 * when governance is what closed them); nothing matching answers `unknown`. A refusal always lists the reachable
 * models nearest to what was asked (the closest few, however far), so the parent can pick again in one call.
 */
import { compareTiers } from '@cuckcode/model-routing';
import type { WorkerModel } from '../types.ts';
import type { WorkerCandidate, WorkerModelMatch } from './worker.ts';

/** One model as the matcher sees it: the catalogue's names and tier, and whether a call to it would be served. */
export interface WorkerCatalogueModel extends WorkerCandidate {
  /** An account or pool the person can bill serves it, its vendor still lists it, and no rule closes it. */
  readonly reachable: boolean;
  /** Why governance closes it (a blocked vendor, the AI policy), or null; a closed model is never reachable. */
  readonly blocked?: string | null;
  /** Other names it answers to exactly (its vendor's own model id, say). */
  readonly aliases?: readonly string[];
  /** What it can do (tools, images, reasoning), for the parent's briefing (`list_models`). */
  readonly capabilities?: readonly string[];
  readonly contextTokens?: number;
  /** Price per million tokens in USD (null: unknown, which the ledger names, never a zero). */
  readonly inputPerMTok?: number | null;
  readonly outputPerMTok?: number | null;
  /** Runs on the owner's own machine (a local model): the first call is slow while it loads. */
  readonly local?: boolean;
}

/** How many near matches a refusal lists. */
export const NEAR_MATCHES = 5;

/** Words that say nothing about which model ("use the qwen model"). */
const FILLER = new Set(['the', 'a', 'an', 'model', 'models', 'use', 'using', 'with', 'via', 'on', 'llm']);

interface Words {
  readonly alpha: readonly string[];
  /** Version-like numbers, in order ("5.5", "3", "480"). */
  readonly numbers: readonly string[];
}

/** Lower-cased words split at letters and digits; `3p8` and `5-5` read as the versions they are. */
export function wordsOf(text: string): Words {
  const lowered = text.toLowerCase().replace(/(\d)p(\d)/g, '$1.$2');
  const raw = lowered.split(/[^a-z0-9.]+/).flatMap((piece) => piece.match(/[a-z]+|\d+(?:\.\d+)*/g) ?? []);
  const alpha: string[] = [];
  const numbers: string[] = [];
  let run: string[] = [];
  const flush = (): void => {
    if (run.length > 0) numbers.push(run.join('.'));
    run = [];
  };
  for (const token of raw) {
    if (/^\d/.test(token)) {
      // A run of short integers is one version ("5-5" → 5.5); a long one (a date, a parameter count) stands alone.
      if (/^\d{1,2}$/.test(token)) run.push(token);
      else {
        flush();
        numbers.push(token);
      }
    } else {
      flush();
      if (!FILLER.has(token)) alpha.push(token);
    }
  }
  flush();
  return { alpha, numbers };
}

/**
 * A version as one comparable number, component by component ("3.10" is above "3.8", "3.12" above "3.10"): each part
 * after the major is an integer in its own thousandth, so the distance between two versions of a major still orders.
 */
const versionValue = (version: string): number =>
  version
    .split('.')
    .slice(0, 3)
    .reduce((sum, part, index) => sum + Math.min(Number(part), 999) / 1000 ** index, 0);
const majorOf = (version: string): number => Number(version.split('.')[0] ?? '0');

interface Scored {
  readonly model: WorkerCatalogueModel;
  readonly words: Words;
  /** Its version: the first number of its id (without the vendor), else of its display name. */
  readonly version: string | null;
}

function scoredOf(model: WorkerCatalogueModel): Scored {
  const slug = model.modelId.includes('/') ? model.modelId.slice(model.modelId.indexOf('/') + 1) : model.modelId;
  const vendor = model.modelId.includes('/') ? model.modelId.slice(0, model.modelId.indexOf('/')) : '';
  const own = wordsOf(slug);
  const shown = wordsOf(model.displayName);
  return {
    model,
    words: {
      alpha: [...new Set([...wordsOf(vendor).alpha, ...own.alpha, ...shown.alpha])],
      numbers: [...own.numbers, ...shown.numbers],
    },
    version: own.numbers[0] ?? shown.numbers[0] ?? null,
  };
}

const wordFits = (asked: string, words: readonly string[]): boolean =>
  words.some((word) => word === asked || (asked.length >= 4 && word.startsWith(asked)));

/** Character bigrams' overlap (Dice), for "did you mean": 0 to 1. */
function likeness(a: string, b: string): number {
  const grams = (text: string): string[] =>
    Array.from({ length: Math.max(0, text.length - 1) }, (_, index) => text.slice(index, index + 2));
  const left = grams(a);
  const right = grams(b);
  if (left.length === 0 || right.length === 0) return 0;
  const pool = [...right];
  let shared = 0;
  for (const gram of left) {
    const at = pool.indexOf(gram);
    if (at >= 0) {
      shared += 1;
      pool.splice(at, 1);
    }
  }
  return (2 * shared) / (left.length + right.length);
}

const flat = (words: Words): string => [...words.alpha, ...words.numbers].join('');

const candidateOf = (model: WorkerCatalogueModel): WorkerCandidate => ({
  modelId: model.modelId,
  displayName: model.displayName,
  tier: model.tier,
});

/** The reachable models nearest to what was asked: its family first, then by likeness (never empty while any is). */
function nearTo(asked: Words, all: readonly Scored[], family: ReadonlySet<string>): readonly WorkerCandidate[] {
  const target = flat(asked);
  return all
    .filter((scored) => scored.model.reachable)
    .map((scored) => ({
      scored,
      score:
        (family.has(scored.model.modelId) ? 1 : 0) +
        (asked.alpha.some((word) => wordFits(word, scored.words.alpha)) ? 0.5 : 0) +
        likeness(target, flat(scored.words)),
    }))
    .sort((a, b) => b.score - a.score || a.scored.model.modelId.localeCompare(b.scored.model.modelId))
    .slice(0, NEAR_MATCHES)
    .map((entry) => candidateOf(entry.scored.model));
}

const workerOf = (model: WorkerCatalogueModel, asked: string): WorkerModel => ({
  modelId: model.modelId,
  displayName: model.displayName,
  tier: model.tier,
  asked,
  effort: null,
});

/** The words a parent used, matched against the catalogue (see the module comment for the rule). */
export function matchWorkerModel(askedText: string, models: readonly WorkerCatalogueModel[]): WorkerModelMatch {
  const asked = askedText.trim();
  const lowered = asked.toLowerCase();
  const all = models.map(scoredOf);
  const exact = all.find(({ model }) => {
    const slug = model.modelId.slice(model.modelId.indexOf('/') + 1);
    return [model.modelId, slug, model.displayName, ...(model.aliases ?? [])].some(
      (name) => name.toLowerCase() === lowered,
    );
  });
  const words = wordsOf(asked);
  if (exact !== undefined) {
    if (exact.model.reachable) return { ok: true, model: workerOf(exact.model, asked), exact: true };
    return refusal(exact.model.blocked ?? null, words, all, new Set([exact.model.modelId]));
  }
  if (words.alpha.length === 0) return { ok: false, reason: 'unknown', near: nearTo(words, all, new Set()) };
  const wanted = words.numbers[0] ?? null;
  const family = all.filter((scored) => {
    if (!words.alpha.every((word) => wordFits(word, scored.words.alpha))) return false;
    if (wanted === null) return true;
    // Within a major version of what was asked; a model with no version only matches a request without one.
    return scored.version !== null && Math.abs(majorOf(scored.version) - majorOf(wanted)) < 1;
  });
  if (family.length === 0) {
    const sameName = all.filter((scored) => words.alpha.every((word) => wordFits(word, scored.words.alpha)));
    return { ok: false, reason: 'unknown', near: nearTo(words, all, new Set(sameName.map((s) => s.model.modelId))) };
  }
  const reachable = family.filter((scored) => scored.model.reachable);
  if (reachable.length === 0) {
    const closed = family.find((scored) => (scored.model.blocked ?? null) !== null)?.model.blocked ?? null;
    return refusal(closed, words, all, new Set(family.map((scored) => scored.model.modelId)));
  }
  const distance = (scored: Scored): number =>
    wanted === null || scored.version === null ? 0 : Math.abs(versionValue(scored.version) - versionValue(wanted));
  const newer = (scored: Scored): number => (scored.version === null ? -1 : versionValue(scored.version));
  const extra = (scored: Scored): number => scored.words.alpha.length - words.alpha.length;
  const [best] = [...reachable].sort(
    (a, b) =>
      distance(a) - distance(b) ||
      newer(b) - newer(a) ||
      extra(a) - extra(b) ||
      compareTiers(a.model.tier, b.model.tier) ||
      a.model.modelId.localeCompare(b.model.modelId),
  );
  if (best === undefined) return { ok: false, reason: 'unknown', near: [] };
  return { ok: true, model: workerOf(best.model, asked), exact: false };
}

function refusal(
  blocked: string | null,
  words: Words,
  all: readonly Scored[],
  family: ReadonlySet<string>,
): WorkerModelMatch {
  const near = nearTo(words, all, family);
  return blocked === null
    ? { ok: false, reason: 'unreachable', near }
    : { ok: false, reason: 'blocked', near, blocked };
}

/**
 * Whether the person's own message asked for this: every word of `asked` (the model as the parent named it) is in
 * it, or it says "frontier". The person's text is the server's, never the parent's, so a parent cannot open Frontier's
 * `person` way in by naming a model the person never mentioned.
 */
export function personAskedFor(personText: string | null, asked: string | null): boolean {
  if (personText === null) return false;
  const said = wordsOf(personText);
  if (said.alpha.includes('frontier')) return true;
  if (asked === null) return false;
  const wanted = wordsOf(asked);
  if (wanted.alpha.length === 0) return false;
  return (
    wanted.alpha.every((word) => wordFits(word, said.alpha)) &&
    wanted.numbers.every((number) => said.numbers.includes(number))
  );
}
