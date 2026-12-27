/**
 * Machine tags (ledger A3.15; DESIGN.md § Additions 7): `lab`, `production`, `kiosk`, or the owner's own words.
 *
 *   kiosk       never a target: the scheduler skips it and a job that names it is refused, until the tag is removed by hand
 *   production  carries the default change rule (`ask`, ./change-rules.ts)
 *   lab         a label only
 *
 * Pure: the vocabulary, the normal form, and what a set of tags does to placement.
 */
export const BUILT_IN_TAGS = ['lab', 'production', 'kiosk'] as const;
export const MAX_TAGS = 8;
const TAG = /^[a-z0-9][a-z0-9-]{0,29}$/;

/** The normal form of a tag (lower case, trimmed), or null when it is not one. */
export function normalizeTag(raw: string): string | null {
  const tag = raw.trim().toLowerCase();
  return TAG.test(tag) ? tag : null;
}

/** A tag list as stored: every tag normal, no repeats, sorted. Null when any is not a tag or there are too many. */
export function normalizeTags(raw: readonly string[]): readonly string[] | null {
  const tags = new Set<string>();
  for (const entry of raw) {
    const tag = normalizeTag(entry);
    if (tag === null) return null;
    tags.add(tag);
  }
  return tags.size > MAX_TAGS ? null : [...tags].sort();
}

/** A kiosk is never a target (neither the scheduler's choice nor a named machine). */
export const isUntargetable = (tags: readonly string[]): boolean => tags.includes('kiosk');
