/**
 * Root confinement, lexical half: every path a tool receives becomes a normalized root-relative POSIX path
 * (`src/a.ts`, `.` for the root) or fails with `outside_root`. The other half — symlinks — needs the real file
 * system and lives in each host's file system (Node: realpath of the longest existing prefix; memory: the same
 * walk over its own links): a path that is lexically inside can still resolve outside.
 */
import { ToolFailure } from '../protocol/errors.ts';
import { pathGlobMatcher } from '../lib/glob.ts';

export interface PathOptions {
  /** The host's root as an absolute path (POSIX, or `C:\…` / `C:/…`): absolute inputs inside it are mapped. */
  readonly rootAbsolute?: string;
  /** Windows hosts: `\` separates too, and comparisons ignore case. */
  readonly windows?: boolean;
}

function isAbsolute(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

function segmentsOf(path: string, windows: boolean): string[] {
  return (windows ? path.replace(/\\/g, '/') : path).split('/');
}

/** `src/../lib/./a.ts` → `lib/a.ts`; throws `outside_root` for anything that leaves the root. */
export function normalizeRelative(input: string, options: PathOptions = {}): string {
  const windows = options.windows ?? false;
  let path = input;
  if (isAbsolute(path)) {
    const root = options.rootAbsolute;
    if (root === undefined) throw new ToolFailure('outside_root', 'absolute paths are not accepted by this host');
    const rootSegments = segmentsOf(root, windows).filter((segment) => segment !== '');
    const segments = segmentsOf(path, windows).filter((segment) => segment !== '');
    const same = (a: string | undefined, b: string | undefined) =>
      windows ? a?.toLowerCase() === b?.toLowerCase() : a === b;
    if (segments.length < rootSegments.length || !rootSegments.every((segment, i) => same(segment, segments[i]))) {
      throw new ToolFailure('outside_root', 'the path is outside the project root');
    }
    path = segments.slice(rootSegments.length).join('/');
  }
  const out: string[] = [];
  for (const segment of segmentsOf(path, windows)) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) throw new ToolFailure('outside_root', 'the path leaves the project root');
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return out.length === 0 ? '.' : out.join('/');
}

/** `a/b/c` → `a/b`; the root's parent is the root. */
export function parentOf(rel: string): string {
  const slash = rel.lastIndexOf('/');
  return slash < 0 ? '.' : rel.slice(0, slash);
}

export function baseName(rel: string): string {
  return rel.slice(rel.lastIndexOf('/') + 1);
}

export function joinRelative(dir: string, name: string): string {
  return dir === '.' ? name : `${dir}/${name}`;
}

/** Inside `.git` (any case: macOS and Windows file systems ignore it). */
export function isGitInternal(rel: string): boolean {
  const first = rel.split('/')[0] ?? '';
  return first.toLowerCase() === '.git';
}

/**
 * Paths the file tools never touch: `.git/` always (writing `.git/hooks` or `.git/config` would run code), plus the
 * host's configured globs (e.g. `.env*` to keep secrets away from the model).
 */
export class ProtectedPaths {
  readonly #matchers: readonly ((rel: string) => boolean)[];

  constructor(globs: readonly string[] = []) {
    this.#matchers = globs.map(pathGlobMatcher);
  }

  isProtected(rel: string): boolean {
    return isGitInternal(rel) || this.#matchers.some((matches) => matches(rel));
  }

  /** Throws `protected_path`. */
  check(rel: string): void {
    if (this.isProtected(rel)) throw new ToolFailure('protected_path', 'the file tools do not touch this path');
  }
}
