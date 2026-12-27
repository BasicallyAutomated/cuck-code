/**
 * What a shared copy needs from its project (A4g.9): the file on disk (read once, written only by the shared copy)
 * and git (the shared copy's commit). `localDisk` is the hub's own file system under the project's folder; on a
 * server whose tree lives in a sandbox the same port writes through it.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const etagOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);

export class DiskConflict extends Error {
  constructor(file: string) {
    super(`${file} changed on disk since the shared copy read it`);
    this.name = 'DiskConflict';
  }
}

export interface CoEditDiskPort {
  /** The file's text and etag; a missing file is empty text with a null etag. */
  read(file: string): Promise<{ readonly text: string; readonly etag: string | null }>;
  /** Writes `text` if the file is still `baseEtag` (null: must not exist), else throws DiskConflict. */
  write(file: string, text: string, baseEtag: string | null): Promise<{ readonly etag: string }>;
}

export interface CoEditGitPort {
  /** The shape of CuckGitService.commit (../git/service.ts). */
  commit(request: {
    readonly worktree: string;
    readonly message: string;
    readonly paths: readonly string[] | null;
    readonly trailers: Readonly<Record<string, string>>;
  }): Promise<{ readonly sha: string }>;
}

const inside = (root: string, file: string): string => {
  const full = path.resolve(root, file);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new Error(`${file} is outside the project`);
  return full;
};

export function localDisk(root: string): CoEditDiskPort {
  const base = path.resolve(root);
  const current = async (file: string): Promise<string | null> => {
    try {
      return await readFile(inside(base, file), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };
  return {
    async read(file) {
      const text = await current(file);
      return { text: text ?? '', etag: text === null ? null : etagOf(text) };
    },
    async write(file, text, baseEtag) {
      const now = await current(file);
      if ((now === null ? null : etagOf(now)) !== baseEtag) throw new DiskConflict(file);
      const full = inside(base, file);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, text);
      return { etag: etagOf(text) };
    },
  };
}
