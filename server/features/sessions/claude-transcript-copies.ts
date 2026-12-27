/**
 * The copies of one Claude Code conversation under an account's config folder, the one that ran last first. Claude Code
 * keeps `projects/<folder named for the cwd>/<id>.jsonl`, and a chat that moves between its own lane and the project's
 * folder leaves a copy in each (./claude-transcript-move.ts), so the first one found may be the old one: a chat resumed
 * from it forgot everything since. The newest is told by the time of its last entry: a copy's file date is when it was
 * copied, and its size changes with the length of the folder's name written on every line.
 */
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface TranscriptCopy {
  /** The folder's name under `projects`. */
  readonly folder: string;
  readonly path: string;
  readonly size: number;
  /** When its last entry was written (ms; 0: no entry says). */
  readonly lastAt: number;
}

/** How much of a transcript's end is read for its last entry's time. */
const TAIL_BYTES = 512 * 1024;

/** When a transcript line was written (ms), or null. */
export function writtenAt(line: string): number | null {
  try {
    const { timestamp } = JSON.parse(line) as { readonly timestamp?: unknown };
    const at = typeof timestamp === 'string' ? Date.parse(timestamp) : Number.NaN;
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
}

async function lastWrittenAt(path: string, size: number): Promise<number> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    await handle.read(buffer, 0, buffer.length, size - buffer.length);
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      const at = writtenAt(line);
      if (at !== null) return at;
    }
    return 0;
  } finally {
    await handle.close();
  }
}

/** Newest first: by the last entry's time, then the fuller. */
export const newestFirst = (a: Omit<TranscriptCopy, 'folder'>, b: Omit<TranscriptCopy, 'folder'>): number =>
  b.lastAt - a.lastAt || b.size - a.size;

export async function transcriptCopies(configDir: string, engineSessionId: string): Promise<readonly TranscriptCopy[]> {
  if (!/^[\w-]{1,200}$/.test(engineSessionId)) return [];
  const projects = join(configDir, 'projects');
  const copies: TranscriptCopy[] = [];
  for (const folder of await readdir(projects).catch(() => [] as string[])) {
    const path = join(projects, folder, `${engineSessionId}.jsonl`);
    const info = await stat(path).catch(() => null);
    if (info?.isFile() !== true) continue;
    copies.push({ folder, path, size: info.size, lastAt: await lastWrittenAt(path, info.size).catch(() => 0) });
  }
  return copies.sort(newestFirst);
}
