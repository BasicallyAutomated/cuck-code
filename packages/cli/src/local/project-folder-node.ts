/**
 * The project folders' parts that act on THIS machine's disk (Node only: the runtime package stays free of Node): the
 * stray watch over the home and temp folders, real paths for the gate, and a session's scratch removed when it ends
 * and swept when it is old. The CLI's local mode (./project-folder.ts) and the server (server/features/project-folders,
 * by path, as it imports the Node tool host) share it.
 *
 * The watch lists the entries directly in each folder (one level; a stray folder is reported as the folder), skips
 * dot-entries where asked (the home folder: tools' own caches and settings live there, and a write there is a declared
 * outside write, never a stray), leaves out anything inside an excluded folder (the projects root), and reads names
 * and sizes, never contents. The scratch helpers act on exactly the session's own folder and never follow a symlink.
 */
import { lstat, readdir, realpath, rm, unlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import {
  isSafeSegment,
  sessionScratch,
  type ProjectLayout,
  type StrayFile,
  type StrayWatch,
} from '@cuckcode/agent-runtime/tools';

export interface WatchedFolder {
  readonly dir: string;
  /** Skip entries whose name starts with a dot. */
  readonly skipHidden: boolean;
}

/** The folders a session on this machine is watched in: the home folder (dot-entries skipped) and the temp folder. */
export const homeAndTempFolders = (): readonly WatchedFolder[] => [
  { dir: homedir(), skipHidden: true },
  { dir: tmpdir(), skipHidden: false },
];

const within = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

export function nodeStrayWatch(folders: readonly WatchedFolder[], exclude: readonly string[]): StrayWatch {
  return {
    async scan(): Promise<readonly StrayFile[]> {
      const found: StrayFile[] = [];
      for (const folder of folders) {
        const entries = await readdir(folder.dir).catch(() => [] as string[]);
        for (const name of entries) {
          if (folder.skipHidden && name.startsWith('.')) continue;
          const full = path.join(folder.dir, name);
          if (exclude.some((dir) => within(dir, full) || within(full, dir))) continue;
          const stat = await lstat(full).catch(() => null);
          if (stat === null) continue;
          found.push({ path: full, size: stat.isFile() ? stat.size : 0, mtimeMs: stat.mtimeMs });
        }
      }
      return found;
    },
  };
}

/** The real path of `target`, or of its nearest existing parent joined with the rest (a file not written yet). */
export async function realOrNearest(target: string): Promise<string> {
  const rest: string[] = [];
  let current = path.resolve(target);
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

/** The scratch folder inside `projectDir`, refused if any part of the way is a symlink (it is never followed). */
async function scratchRoot(projectDir: string, layout: ProjectLayout): Promise<string | null> {
  let current = projectDir;
  for (const segment of layout.folders.scratch.split('/')) {
    current = path.join(current, segment);
    const stat = await lstat(current).catch(() => null);
    if (stat === null) return null;
    if (!stat.isDirectory()) return null;
  }
  return current;
}

/** Removes exactly `sessionId`'s scratch folder in the project (nothing else); true when there was one. */
export async function removeSessionScratch(
  projectDir: string,
  layout: ProjectLayout,
  sessionId: string,
): Promise<boolean> {
  if (!isSafeSegment(sessionId)) return false;
  const base = await scratchRoot(projectDir, layout);
  if (base === null) return false;
  const own = path.join(projectDir, sessionScratch(layout, sessionId));
  if (path.dirname(own) !== base) return false;
  const stat = await lstat(own).catch(() => null);
  if (stat === null) return false;
  if (stat.isSymbolicLink()) await unlink(own);
  else await rm(own, { recursive: true, force: true });
  return true;
}

/** Removes the scratch folders older than `retentionDays` whose session is not live; answers the ones removed. */
export async function sweepOldScratch(
  projectDir: string,
  layout: ProjectLayout,
  options: { readonly retentionDays: number; readonly now: Date; readonly isLive: (sessionId: string) => boolean },
): Promise<readonly string[]> {
  const base = await scratchRoot(projectDir, layout);
  if (base === null) return [];
  const cutoff = options.now.getTime() - options.retentionDays * 86_400_000;
  const removed: string[] = [];
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (options.isLive(entry.name)) continue;
    const stat = await lstat(path.join(base, entry.name));
    if (stat.mtimeMs > cutoff) continue;
    if (entry.isSymbolicLink() || entry.isFile()) await unlink(path.join(base, entry.name));
    else await rm(path.join(base, entry.name), { recursive: true, force: true });
    removed.push(entry.name);
  }
  return removed;
}
