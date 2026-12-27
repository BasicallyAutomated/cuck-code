/**
 * Path claims (A2.21; § Lanes › Path claims prevent collisions). A lane declares the paths it expects to change: a
 * file, a folder (`src/auth/`, everything under it) or a glob (`src/**\/*.test.ts`). Claims only WARN: a predicted file
 * list is a guess, so an overlap is shown before work starts and an edit into another lane's claim is flagged to both
 * agents, never refused.
 *
 * Two claims overlap when some path could match both. That is decided conservatively (a false "overlap" costs a
 * notice, a missed one a collision): equal claims; a folder and anything under it; a glob and a path it matches; and
 * two globs whose fixed leading parts (up to the first wildcard) are on one line of descent.
 */
import { pathGlobMatcher } from '../../../packages/tool-host/src/lib/glob.ts';

const WILDCARD = /[*?[{]/;

/** A claim as stored: root-relative, forward slashes, no `./`; a folder ends with `/`. */
export function normalizeClaim(claim: string): string {
  const trimmed = claim.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (trimmed === '' || trimmed === '.' || trimmed.split('/').includes('..')) {
    throw new Error(`not a path inside the project: ${claim}`);
  }
  return trimmed.replace(/\/{2,}/g, '/');
}

const isGlob = (claim: string): boolean => WILDCARD.test(claim);
const isFolder = (claim: string): boolean => claim.endsWith('/');

/** The part of a glob before its first wildcard's segment (`src/a/**\/x.ts` → `src/a/`). */
function fixedPrefix(glob: string): string {
  const at = glob.search(WILDCARD);
  if (at < 0) return glob;
  return glob.slice(0, glob.lastIndexOf('/', at) + 1);
}

/** Whether `path` (a file) falls under `claim`. */
export function claimCovers(claim: string, path: string): boolean {
  const file = normalizeClaim(path);
  if (isGlob(claim)) return pathGlobMatcher(claim.includes('/') ? claim : `**/${claim}`)(file);
  if (isFolder(claim)) return file.startsWith(claim);
  return file === claim;
}

function onOneLine(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

export function claimsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  const globA = isGlob(a);
  const globB = isGlob(b);
  if (!globA && !globB) {
    if (isFolder(a)) return b.startsWith(a);
    if (isFolder(b)) return a.startsWith(b);
    return false;
  }
  if (globA && !globB) return isFolder(b) ? onOneLine(fixedPrefix(a), b) : claimCovers(a, b);
  if (!globA && globB) return isFolder(a) ? onOneLine(fixedPrefix(b), a) : claimCovers(b, a);
  return onOneLine(fixedPrefix(a), fixedPrefix(b));
}

/** Every claim of `mine` that overlaps one of `theirs`, and theirs it overlaps (both sorted, unique). */
export function overlapping(mine: readonly string[], theirs: readonly string[]): readonly string[] {
  const out = new Set<string>();
  for (const a of mine) for (const b of theirs) if (claimsOverlap(a, b)) out.add(a);
  return [...out].sort();
}
