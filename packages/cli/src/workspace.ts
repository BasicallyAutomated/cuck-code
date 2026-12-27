/**
 * Which folder the agent works on. Normally the project root: `--root`, else the current folder. With `--mock` (no
 * server), `--mock-workspace` decides, safest first:
 *
 *  - `sample` (default): a new temporary folder with the sample project the mock agent's scenarios are written for;
 *  - `copy`: a temporary copy of the project folder (without `node_modules`; refused above COPY_LIMIT files);
 *  - `in-place`: the project folder itself, after a confirmation (`--yes` headless).
 *
 * Temporary folders are kept after exit (their path is printed) so the result can be inspected.
 */
import { cp, mkdtemp, readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MockWorkspace } from './args.ts';
import { COMMAND } from './brand.ts';
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';
import { writeSampleProject } from './sample.ts';

/** Most files `--mock-workspace copy` copies. */
export const COPY_LIMIT = 5_000;
const SKIP_IN_COPY = new Set(['node_modules']);

export async function resolveRoot(asked: string | null, cwd: string = process.cwd()): Promise<string> {
  const target = path.resolve(cwd, asked ?? '.');
  const info = await stat(target).catch(() => null);
  if (!info) throw new CliError(EXIT.usage, say('errors.noRoot', { path: target }));
  if (!info.isDirectory()) throw new CliError(EXIT.usage, say('errors.notFolder', { path: target }));
  return realpath(target);
}

async function countFiles(dir: string, limit: number): Promise<number> {
  let count = 0;
  const queue = [dir];
  while (queue.length > 0 && count < limit) {
    const current = queue.pop() ?? dir;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (SKIP_IN_COPY.has(entry.name)) continue;
      if (entry.isDirectory()) queue.push(path.join(current, entry.name));
      else count += 1;
    }
  }
  return count;
}

export interface Workspace {
  readonly root: string;
  /** What to tell the user about it (mock mode), or null. */
  readonly notice: string | null;
}

export interface MockWorkspaceOptions {
  readonly kind: MockWorkspace;
  readonly projectRoot: string;
  /** Asks the user (interactive); answers whether to go on. Null: headless (needs `yes`). */
  readonly confirm: ((question: string) => Promise<boolean>) | null;
  readonly yes: boolean;
}

export async function prepareMockWorkspace(options: MockWorkspaceOptions): Promise<Workspace> {
  const { kind, projectRoot } = options;
  if (kind === 'in-place') {
    if (!options.yes) {
      if (options.confirm === null)
        throw new CliError(EXIT.usage, say('errors.inPlaceNeedsYes', { path: projectRoot }));
      if (!(await options.confirm(say('confirm.inPlace', { path: projectRoot })))) {
        throw new CliError(EXIT.interrupted, say('tui.cancelled'));
      }
    }
    return { root: projectRoot, notice: say('warnings.mockInPlace', { path: projectRoot }) };
  }
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), `${COMMAND}-mock-`)));
  if (kind === 'sample') {
    await writeSampleProject(temp);
    return { root: temp, notice: say('warnings.mockSample', { path: temp }) };
  }
  if ((await countFiles(projectRoot, COPY_LIMIT)) >= COPY_LIMIT) {
    throw new CliError(EXIT.usage, say('errors.copyTooLarge', { files: COPY_LIMIT }));
  }
  await cp(projectRoot, temp, {
    recursive: true,
    filter: (source) => !SKIP_IN_COPY.has(path.basename(source)),
    // Links stay links (a link out of the project is refused by the host, as in the original).
    verbatimSymlinks: true,
  });
  return { root: temp, notice: say('warnings.mockCopy', { path: temp }) };
}
