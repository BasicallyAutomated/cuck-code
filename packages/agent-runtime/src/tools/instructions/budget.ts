/**
 * How much instruction text a session carries. Nothing is dropped silently: a file over its share is given as its
 * always sections, its start and an index of its headings, ending with a marker naming how much was kept and how to
 * load the rest (./fit.ts, D15; `cutTo` below is the start-only cut it falls back to for a file with no heading), and a
 * file that does not fit at all is listed by path.
 *
 *  - Each file has a cap: the root files (the project's own CLAUDE.md / AGENTS.md, CLAUDE.local.md, the person's user
 *    file) `ROOT_FILE_CHARS`, every nested file and rules file `FILE_CHARS`.
 *  - The session has a TOTAL budget, a share of the model's context window (`INSTRUCTION_SHARE`, four characters a
 *    token like every estimate here). The files loaded at the start get `START_SHARE` of it, shared fairly: small files
 *    are kept whole and the large ones are cut to one level, after the root files' always sections are set aside
 *    (./load.ts). What the start leaves, plus the rest, is for the files loaded lazily when the work reaches their
 *    folder.
 */

/** A root file's cap (about 40k tokens). AutoHUB's root CLAUDE.md is ~320k characters: it is indexed (./fit.ts). */
export const ROOT_FILE_CHARS = 160_000;
/** A nested or rules file's cap. */
export const FILE_CHARS = 60_000;
/** The share of the model's context window instruction files may take, all of them together. */
export const INSTRUCTION_SHARE = 0.15;
/** The share of that budget the files loaded at the start may take; the rest is kept for lazily loaded ones. */
export const START_SHARE = 0.7;
/** The context window assumed when the host does not know the model's. */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
/** Below this many characters a file is listed by path instead of being kept as a stub. */
export const MIN_KEPT_CHARS = 800;

/** The total instruction budget, in characters, for a model with `contextWindowTokens`. */
export function instructionBudget(contextWindowTokens: number | null | undefined): number {
  const window =
    contextWindowTokens === null || contextWindowTokens === undefined || contextWindowTokens <= 0
      ? DEFAULT_CONTEXT_WINDOW_TOKENS
      : contextWindowTokens;
  return Math.floor(window * INSTRUCTION_SHARE * 4);
}

/** The line a cut file ends with. */
export const cutMarker = (kept: number, total: number, path: string): string =>
  `[cut: kept ${String(kept)} of ${String(total)} characters; read the rest with the file tool at ${path}]`;

export interface CutText {
  readonly text: string;
  readonly truncated: boolean;
  /** The file's length before any cut. */
  readonly totalChars: number;
}

/** `text` kept to `limit` characters (cut at a line end when one is close), with the marker when anything was cut. */
export function cutTo(text: string, limit: number, path: string): CutText {
  if (text.length <= limit) return { text, truncated: false, totalChars: text.length };
  let kept = text.slice(0, Math.max(0, limit));
  const lineEnd = kept.lastIndexOf('\n');
  if (lineEnd > 0 && kept.length - lineEnd < 2_000) kept = kept.slice(0, lineEnd);
  kept = kept.replace(/\s+$/, '');
  return { text: `${kept}\n\n${cutMarker(kept.length, text.length, path)}`, truncated: true, totalChars: text.length };
}

/**
 * Fair shares of `budget` for files wanting `wants[i]` characters each (already capped): everything when it fits,
 * else one level `T` so that every file keeps `min(want, T)`. Returned in the same order.
 */
export function fairShares(wants: readonly number[], budget: number): number[] {
  const total = wants.reduce((sum, want) => sum + want, 0);
  if (total <= budget) return [...wants];
  const sorted = [...wants].sort((a, b) => a - b);
  let left = Math.max(0, budget);
  let level = 0;
  for (let at = 0; at < sorted.length; at += 1) {
    const want = sorted[at] ?? 0;
    const remaining = sorted.length - at;
    if (want * remaining <= left) left -= want;
    else {
      level = Math.floor(left / remaining);
      break;
    }
  }
  // The loop always breaks: the wants add up to more than the budget.
  return wants.map((want) => Math.min(want, level));
}
