/**
 * Reading a project's own files from the runner side (A3.18): its manifests and `.devcontainer/devcontainer.json`,
 * which decide a warm image's key. The runner reads them as itself, so a project must never be able to point one
 * at a file outside its folder: a path is refused unless every part of it below the project folder is a real
 * directory or a regular file (no symlink anywhere), it stays under the folder after `realpath`, and it is small.
 * A refused or missing file reads as absent; the reason is kept for the warm status.
 */
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

/** A manifest larger than this is not read (a lockfile of a big monorepo fits; a vendored blob does not). */
export const MAX_PROJECT_FILE_BYTES = 4 * 1024 * 1024;

export type ProjectFile =
  | { readonly kind: 'file'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'refused'; readonly reason: string };

/** `relative` (posix, no `..`) under `projectDir`, read safely; see the module comment. */
export async function readProjectFile(projectDir: string, relative: string): Promise<ProjectFile> {
  if (relative.startsWith('/') || relative.split('/').some((part) => part === '..' || part === '' || part === '.')) {
    return { kind: 'refused', reason: 'not a plain relative path' };
  }
  let base: string;
  try {
    base = await realpath(projectDir);
  } catch {
    return { kind: 'absent' };
  }
  const parts = relative.split('/');
  let at = base;
  for (const [index, part] of parts.entries()) {
    at = path.join(at, part);
    let stat;
    try {
      stat = await lstat(at);
    } catch {
      return { kind: 'absent' };
    }
    if (stat.isSymbolicLink())
      return { kind: 'refused', reason: `${parts.slice(0, index + 1).join('/')} is a symlink` };
    const last = index === parts.length - 1;
    if (!last && !stat.isDirectory()) return { kind: 'absent' };
    if (last && !stat.isFile()) return { kind: 'refused', reason: `${relative} is not a regular file` };
    if (last && stat.size > MAX_PROJECT_FILE_BYTES) return { kind: 'refused', reason: `${relative} is too large` };
  }
  // O_NOFOLLOW: a symlink swapped in between the checks and the open is refused by the kernel.
  let handle;
  try {
    handle = await open(at, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return { kind: 'refused', reason: `${relative} could not be opened` };
  }
  try {
    const real = await realpath(at);
    if (!real.startsWith(`${base}${path.sep}`))
      return { kind: 'refused', reason: `${relative} is outside the project` };
    const buffer = await handle.readFile();
    if (buffer.length > MAX_PROJECT_FILE_BYTES) return { kind: 'refused', reason: `${relative} is too large` };
    return { kind: 'file', text: buffer.toString('utf8') };
  } finally {
    await handle.close();
  }
}
