/**
 * Writing an accepted report section into the project's folder (A2d.7). Every path is relative to the project and
 * stays inside it: no `..`, no absolute path, and no link on the way (each folder is checked, and the file is opened
 * without following one), so a project that holds a link where the data folder should be cannot point a write elsewhere.
 *
 * A file with several entries (tasks, skills, roles, hooks) keeps each entry in its own block, marked with the
 * entry's id: writing again replaces that entry's block and adds new ones, so accepting twice (after a crash) or a
 * re-import's accept never duplicates an entry, and what an earlier import wrote stays.
 */
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../../../core/errors.ts';
import { safeRelative } from '../paths.ts';

const MARK = '<!-- import-entry: ';

async function ensureDir(root: string, relative: string): Promise<void> {
  let current = root;
  for (const segment of relative.split('/').filter((part) => part !== '')) {
    current = path.join(current, segment);
    const stat = await lstat(current).catch(() => null);
    if (stat === null) await mkdir(current, { mode: 0o700 });
    else if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new HttpError('conflict', `The project's ${relative} is not a plain folder; nothing was written.`);
    }
  }
}

/** Writes `text` at `relative` inside `root`, never through a link. */
export async function writeInside(root: string, relative: string, text: string): Promise<void> {
  const safe = safeRelative(relative);
  if (safe === null) throw new HttpError('validation', 'A report entry names a path outside the project.');
  await ensureDir(root, path.posix.dirname(safe) === '.' ? '' : path.posix.dirname(safe));
  const handle = await open(
    path.join(root, safe),
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  ).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new HttpError('conflict', `The project's ${safe} is a link; nothing was written.`);
    }
    throw error;
  });
  try {
    await handle.writeFile(text, 'utf8');
  } finally {
    await handle.close();
  }
}

async function readInside(root: string, relative: string): Promise<string | null> {
  const safe = safeRelative(relative);
  if (safe === null) return null;
  const stat = await lstat(path.join(root, safe)).catch(() => null);
  if (stat?.isFile() !== true) return null;
  return readFile(path.join(root, safe), 'utf8');
}

export interface Block {
  readonly id: string;
  readonly text: string;
}

/** The entry blocks of a file written by `mergeBlocks` (anything outside a block is dropped). */
export function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  for (const part of text.split(MARK).slice(1)) {
    const end = part.indexOf(' -->');
    if (end < 0) continue;
    out.push({ id: part.slice(0, end), text: part.slice(end + 4).trim() });
  }
  return out;
}

/** Writes `blocks` into the file at `relative`, replacing blocks with the same id and keeping the others. */
export async function mergeBlocks(
  root: string,
  relative: string,
  title: string,
  blocks: readonly Block[],
): Promise<void> {
  const existing = blocksOf((await readInside(root, relative)) ?? '');
  const merged = new Map(existing.map((block) => [block.id, block.text]));
  for (const block of blocks) merged.set(block.id, block.text);
  const body = [...merged].map(([id, text]) => `${MARK}${id.replace(/-->/g, '')} -->\n${text}\n`);
  await writeInside(root, relative, `# ${title}\n\n${body.join('\n')}`);
}
