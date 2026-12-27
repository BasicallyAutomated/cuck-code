/**
 * Notes that may belong to another project (D11; src/api/contract/claude-transfer.ts › ClaudeTransferForeignHint): a
 * Claude Code folder can hold work for more than one repository (AutoHUB's holds the Cuck Code lead's notes too), so a
 * packed note that names a path inside ANOTHER git work tree on this machine is flagged in the summary, for the person
 * to leave it out with `--exclude`. The repo's own path is taken out of the text first (a path with a space in it
 * would otherwise read as a shorter path in the folder above). Read only: it only looks for `.git` above each path.
 */
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { ClaudeTransferForeignHint } from '../../../../src/api/contract/index.ts';

/** Absolute POSIX paths in a text (stopping at white space, quotes and brackets). */
const ABSOLUTE = /(?:^|[\s`'"([<=:])(\/[^\s`'"()[\]<>,;]+)/g;
const MAX_PATHS_PER_NOTE = 40;

const inside = (folder: string, root: string): boolean => folder === root || folder.startsWith(`${root}/`);

export class RepoFinder {
  readonly #cache = new Map<string, string | null>();

  /** The git work tree holding `folder` (the nearest folder above with a `.git`), or null. */
  async topOf(folder: string): Promise<string | null> {
    const chain: string[] = [];
    let current = folder;
    let found: string | null = null;
    while (current !== path.dirname(current)) {
      const known = this.#cache.get(current);
      if (known !== undefined) {
        found = known;
        break;
      }
      chain.push(current);
      if ((await lstat(path.join(current, '.git')).catch(() => null)) !== null) {
        found = current;
        break;
      }
      current = path.dirname(current);
    }
    for (const one of chain) this.#cache.set(one, found);
    return found;
  }
}

/** The packed notes (bundle path → text) that name a path in another work tree than `repos`. */
export async function foreignHints(
  notes: readonly (readonly [string, string])[],
  repos: readonly string[],
  home: string | null,
  finder: RepoFinder = new RepoFinder(),
): Promise<ClaudeTransferForeignHint[]> {
  const out: ClaudeTransferForeignHint[] = [];
  for (const [bundled, raw] of notes) {
    let text = raw;
    for (const repo of repos) text = text.split(repo).join(' ');
    const others = new Set<string>();
    let looked = 0;
    for (const match of text.matchAll(ABSOLUTE)) {
      if (looked >= MAX_PATHS_PER_NOTE) break;
      const named = (match[1] ?? '').replace(/[.:]+$/, '');
      if (named === '' || named === '/') continue;
      looked += 1;
      const top = await finder.topOf(named);
      if (top === null || (home !== null && top === home)) continue;
      if (repos.some((repo) => inside(top, repo))) continue;
      others.add(top);
    }
    for (const otherRepo of [...others].sort()) out.push({ path: bundled, otherRepo });
  }
  return out;
}
