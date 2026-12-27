/**
 * Folder paths as git prints them. `git worktree list` names each tree by its REAL path (every symlink resolved), so a
 * tree made at `<WORKTREES_ROOT>/…` through a symlinked root (a larger disk linked in) is listed somewhere else than
 * the path it was made at. Every comparison with git's listing, and every path a tree is made at, goes through
 * `realFolder`, so both sides name the same folder the same way.
 */
import { realpathSync } from 'node:fs';
import path from 'node:path';

/** `dir` absolute, with every symlink in the part that exists resolved; the part that does not exist yet as given. */
export function realFolder(dir: string): string {
  const resolved = path.resolve(dir);
  let head = resolved;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync.native(head), ...rest);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return resolved;
      rest.unshift(path.basename(head));
      head = parent;
    }
  }
}

/** Whether two paths name the same folder (each through `realFolder`). */
export const sameFolder = (a: string, b: string): boolean => realFolder(a) === realFolder(b);
