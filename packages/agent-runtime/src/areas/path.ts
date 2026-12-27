/**
 * Area paths and the lookup every lane shares: which confirmed area a repo-relative path belongs to. Pure: no I/O.
 */
import type { AreaStatus } from './types.ts';

/**
 * A repo-relative path in the stored form: POSIX, no leading `./` or `/`, no trailing slash, no empty, `.` or `..`
 * segment. Null for the root (`''`, `.`, `./`). Throws on a path that is absolute, uses a backslash or a drive
 * letter, or climbs out of the root: such a path names no area.
 */
export function normalizeAreaPath(path: string): string | null {
  if (path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
    throw new Error(`not a root-relative POSIX path: ${path}`);
  }
  const segments = path.split('/').filter((segment, i) => segment.length > 0 && !(i === 0 && segment === '.'));
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error(`a path may not use . or .. segments: ${path}`);
  }
  return segments.length === 0 ? null : segments.join('/');
}

/** True when `path` is `area` itself or a path under it (segment-wise: `plugins/tab` does not hold `plugins/table`). */
export function isUnderArea(area: string, path: string): boolean {
  return path === area || path.startsWith(`${area}/`);
}

/**
 * The CONFIRMED area a repo-relative path belongs to: the longest confirmed area path that is the path itself or a
 * folder above it. Suggested and ignored areas never match. Null when the path is the root, invalid, or under no
 * confirmed area (it then belongs to the whole project). Areas never nest when `detectAreas` made them; a person may
 * still confirm nested ones by hand, and the innermost wins.
 */
export function areaForPath<A extends { readonly path: string; readonly status: AreaStatus }>(
  areas: readonly A[],
  relPath: string,
): A | null {
  let path: string | null;
  try {
    path = normalizeAreaPath(relPath);
  } catch {
    return null;
  }
  if (path === null) return null;
  let best: A | null = null;
  for (const area of areas) {
    if (area.status !== 'confirmed' || !isUnderArea(area.path, path)) continue;
    if (best === null || area.path.length > best.path.length) best = area;
  }
  return best;
}
