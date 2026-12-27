/**
 * The worker path of the import (A2d.1; DESIGN.md § Legacy project import: "a path on an opted-in machine, through a
 * lease"). The source is a folder on a paired machine. No protocol change: the importer holds a short Direct lease on
 * the machine whose ROOT is the folder, and reads the tree through the lease's own file tools (`fs.list`, `fs.read`),
 * the way any session reads a project on a worker. That is where the two boundaries live, and both are the worker's,
 * not this file's:
 *
 *  - the worker refuses a lease root its configuration does not allow (`cuck worker --root`), so a path outside the
 *    worker's roots never opens: it is `source_refused`, and nothing is read;
 *  - the host confines every file tool to the root and resolves links itself (`outside_root`), so a link planted in
 *    the folder cannot reach a file outside it. On top of that the walk never follows a link at all (the same rule as
 *    the staging walk, ./stage.ts): a link is counted and left, so even a link that stays inside the folder is not
 *    read twice or as a different file.
 *
 * The bytes arrive as base64 through `fs.read`, within the host's `maxReadBytes`; a larger file is left out and
 * counted (it shows in the item's "ignored" count) rather than half-read. The repository's own `.git` is off-limits to
 * file tools (`protected_path`), so a worker source arrives without its history and gets the one "Imported" commit.
 * The files land in the work folder, and from there it is the ordinary import (the walk, the budget, the limit, the
 * secret scan, ...), so a value planted in the worker's folder is moved out of the tree like any other.
 */
import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import type { ToolName, ToolOutput, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { ToolError } from '../../../packages/tool-host/src/protocol/errors.ts';
import { IgnoreMatcher } from './ignore.ts';
import { safeRelative } from './paths.ts';
import { ImportRefusal } from './refusal.ts';

/** An open lease on the worker's folder: the file tools, and how much one read may carry. */
export interface WorkerFolder {
  call<T extends ToolName>(tool: T, input: unknown, signal: AbortSignal): Promise<ToolResult<T>>;
  readonly maxReadBytes: number;
  /** Ends the lease (always called). */
  close(): Promise<void>;
}

/** Opens a lease on `machineId` rooted at `root` for `userId`; refuses with an `ImportRefusal` when it may not. */
export type OpenWorkerFolder = (userId: string, machineId: string, root: string) => Promise<WorkerFolder>;

export interface WorkerWalkLimits {
  readonly maxFiles: number;
  readonly maxBytes: number;
}

const MAX_DEPTH = 64;

/** The folder a person names on the worker: absolute (POSIX or a drive), no NUL, no `..` segment. */
export function checkWorkerPath(requested: string): string {
  const bad = (why: string): never => {
    throw new ImportRefusal('source_refused', `That machine path ${why}.`);
  };
  if (requested.includes('\0')) bad('is not valid');
  if (!(requested.startsWith('/') || /^[A-Za-z]:[\\/]/.test(requested) || requested.startsWith('\\\\')))
    bad('must be absolute');
  if (requested.split(/[\\/]+/).some((segment) => segment === '..')) bad('must not contain ".."');
  return requested;
}

const isFailure = (result: ToolResult): result is { readonly ok: false; readonly error: ToolError } => !result.ok;

/** What a failed call means for the import: the worker's refusal of the folder, or a read it could not make. */
function failed(error: ToolError, what: string): ImportRefusal {
  if (error.code === 'outside_root' || error.code === 'permission_denied' || error.code === 'not_found')
    return new ImportRefusal('source_refused', `The machine would not let ${what} be read.`);
  return new ImportRefusal('source_unavailable', `The machine could not read ${what}.`);
}

/**
 * Reads the folder's tree through the lease into `dest`, skipping what `.gitignore` and the default list drop (so
 * `node_modules` is never pulled over the link), never following a link, within `limits`. Answers how many entries
 * were left out and how many links were skipped.
 */
export async function pullWorkerFolder(
  folder: WorkerFolder,
  dest: string,
  limits: WorkerWalkLimits,
  signal: AbortSignal,
): Promise<{ readonly skipped: number; readonly links: number; readonly files: number }> {
  await mkdir(dest, { recursive: true, mode: 0o700 });
  let skipped = 0;
  let links = 0;
  let files = 0;
  let bytes = 0;
  const queue: { readonly dir: string; readonly matcher: IgnoreMatcher; readonly depth: number }[] = [
    { dir: '', matcher: new IgnoreMatcher(true), depth: 0 },
  ];
  while (queue.length > 0) {
    signal.throwIfAborted();
    const next = queue.shift();
    if (next === undefined) break;
    const listed = await folder.call('fs.list', { path: next.dir === '' ? '.' : next.dir, depth: 1 }, signal);
    if (isFailure(listed)) throw failed(listed.error, 'the folder');
    const output: ToolOutput<'fs.list'> = listed.output;
    if (output.truncated) throw new ImportRefusal('over_budget', 'A folder on the machine holds too many entries.');
    let matcher = next.matcher;
    if (output.entries.some((entry) => entry.name === '.gitignore' && entry.kind === 'file')) {
      const text = await folder.call(
        'fs.read',
        { path: next.dir === '' ? '.gitignore' : `${next.dir}/.gitignore` },
        signal,
      );
      if (!isFailure(text)) matcher = matcher.with(text.output.content.slice(0, 256 * 1024), next.dir);
    }
    for (const entry of [...output.entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const relative = next.dir === '' ? entry.name : `${next.dir}/${entry.name}`;
      const safe = safeRelative(relative);
      if (safe === null) {
        throw new ImportRefusal('unsafe_archive', 'A file on the machine has a name that cannot be imported safely.');
      }
      if (entry.kind === 'symlink' || entry.kind === 'other') {
        links++;
        continue;
      }
      if (matcher.ignores(safe, entry.kind === 'dir')) {
        skipped++;
        continue;
      }
      if (entry.kind === 'dir') {
        if (next.depth + 1 > MAX_DEPTH) throw new ImportRefusal('over_budget', 'The folder nests too deeply.');
        queue.push({ dir: safe, matcher, depth: next.depth + 1 });
        continue;
      }
      if (entry.size > folder.maxReadBytes) {
        skipped++;
        continue;
      }
      files++;
      bytes += entry.size;
      if (files > limits.maxFiles)
        throw new ImportRefusal('over_budget', `The project has more than ${String(limits.maxFiles)} files to import.`);
      if (bytes > limits.maxBytes)
        throw new ImportRefusal(
          'over_budget',
          `The project is larger than ${String(limits.maxBytes)} bytes to import.`,
        );
      const read = await folder.call('fs.read', { path: safe, encoding: 'base64' }, signal);
      if (isFailure(read)) {
        if (read.error.code === 'too_large') {
          skipped++;
          files--;
          bytes -= entry.size;
          continue;
        }
        throw failed(read.error, 'a file');
      }
      await mkdir(path.dirname(path.join(dest, safe)), { recursive: true, mode: 0o700 });
      await writeBytes(path.join(dest, safe), Buffer.from(read.output.content, 'base64'));
    }
  }
  return { skipped, links, files };
}

/** A new file, never through a link (the folder is ours, but nothing here follows one either). */
async function writeBytes(target: string, bytes: Buffer): Promise<void> {
  const handle = await open(
    target,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.write(bytes);
  } finally {
    await handle.close();
  }
}
