/**
 * Files for sync and collect (A3.5): a bundle sits for a moment in a folder that a sandbox can write too (the hub's
 * project folder, a worker session's folder), and is then read or written by a process that is NOT sandboxed (the
 * hub, the worker's own process). A planted symlink there would make that process send or overwrite something of
 * its own, so every open here refuses to follow one: the folders are checked segment by segment as they are made,
 * the file is opened with O_NOFOLLOW, and where the OS says (Linux, `/proc/self/fd`) the OPENED file's real path is
 * checked against the expected one before a byte moves, which closes the race of a folder swapped in between.
 */
import { constants } from 'node:fs';
import { lstat, mkdir, open, readlink, realpath, unlink, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

// Windows has no O_NOFOLLOW: there the name is checked with lstat just before it is opened (no sandbox shares a
// folder there, so nothing races that check; a planted link left in the folder is still refused).
const NOFOLLOW = (constants as Partial<typeof constants>).O_NOFOLLOW ?? 0;

/** What O_NOFOLLOW answers for a symlink on POSIX, so a caller sees one error on every platform. */
function symlinkRefused(name: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`ELOOP: ${name} is a symbolic link, not followed`), { code: 'ELOOP' });
}

export class TransferFileRefused extends Error {
  override readonly name = 'TransferFileRefused';
}

/** Makes `root/<segments…>` (each a real folder, never a symlink) and answers its real path. */
export async function confinedDir(root: string, segments: readonly string[]): Promise<string> {
  let current = await realpath(root);
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\'))
      throw new TransferFileRefused(`not a folder name: ${segment}`);
    const next = path.join(current, segment);
    await mkdir(next).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    const stat = await lstat(next);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new TransferFileRefused(`${segment} is not a folder`);
    current = next;
  }
  return current;
}

async function openedPath(handle: FileHandle): Promise<string | null> {
  try {
    return await readlink(`/proc/self/fd/${String(handle.fd)}`);
  } catch {
    return null; // No /proc (macOS, Windows): no sandbox shares those folders (sandboxes are Linux-only).
  }
}

/**
 * Opens `dir/name` (`dir` from `confinedDir`): `read` an existing regular file, `create` a new one (never an existing
 * one), `append` to one this process created. Refused (and nothing created is left behind) unless the opened file
 * is exactly `dir/name`.
 */
export async function openConfined(dir: string, name: string, how: 'read' | 'create' | 'append'): Promise<FileHandle> {
  if (name.includes('/') || name.includes('\\') || name.startsWith('.')) throw new TransferFileRefused('bad file name');
  const expected = path.join(dir, name);
  const flags =
    how === 'read'
      ? constants.O_RDONLY
      : how === 'create'
        ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
        : constants.O_WRONLY | constants.O_APPEND;
  if (NOFOLLOW === 0 && how !== 'create') {
    const stat = await lstat(expected);
    if (stat.isSymbolicLink()) throw symlinkRefused(name);
  }
  const handle = await open(expected, flags | NOFOLLOW, 0o600);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new TransferFileRefused(`${name} is not a file`);
    const real = await openedPath(handle);
    if (real !== null && real !== expected) {
      if (how === 'create') await unlink(real).catch(() => undefined);
      throw new TransferFileRefused(`${name} is not where it should be`);
    }
    if (real === null && (await realpath(dir)) !== dir) throw new TransferFileRefused('the folder moved');
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
