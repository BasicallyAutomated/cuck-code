/**
 * "Which project and area is this folder" on this machine (2026-11-21): the shared resolver
 * (`@cuckcode/agent-runtime/areas` › `resolveFolderLink`) over the folders linked on this machine (the sessions file,
 * ./sessions.ts) and the ones the server knows (`listCodeFolderLinks`: a promoted area's link, a link made from
 * another terminal), with git's answer for the folder (its checkout's top, and for a worktree the main checkout).
 *
 * `cuck`, `cuck claude`, its SessionStart and SessionEnd hooks and `cuck mcp` all ask here, so a subfolder
 * (`plugins/tabletop`) reaches its repo's project with that focus, and a `git worktree add` tree reaches its main
 * repo's project. A folder nothing answers for gets null: the caller offers to create a project, never silently.
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  resolveFolderLink,
  type FolderLink,
  type FolderResolution,
  type GitCheckout,
  type ResolveFolderOptions,
} from '@cuckcode/agent-runtime/areas';

const GIT_TIMEOUT_MS = 5_000;

function git(folder: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', folder, ...args],
      {
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 1 << 20,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      },
      (error, stdout) => {
        resolve(error === null ? stdout : null);
      },
    );
  });
}

const real = async (folder: string): Promise<string> => realpath(folder).catch(() => path.resolve(folder));

/** Where git puts `folder` (its checkout's top and the main checkout of a linked worktree), or null outside git. */
export async function gitCheckoutOf(folder: string): Promise<GitCheckout | null> {
  const out = await git(folder, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
  if (out === null) return null;
  const [top, common] = out.split(/\r?\n/).map((line) => line.trim());
  if (top === undefined || top === '' || common === undefined || common === '') return null;
  const toplevel = await real(top);
  const commonDir = await real(common);
  // A non-bare repository keeps its common dir at `<main checkout>/.git`; a bare one has no main checkout.
  const main = path.basename(commonDir) === '.git' ? await real(path.dirname(commonDir)) : null;
  return { toplevel, mainCheckout: main === null || main === toplevel ? null : main };
}

/** Every working tree of the repository holding `folder` (`git worktree list`), main first; empty outside git. */
export async function worktreesOf(folder: string): Promise<readonly string[]> {
  const out = await git(folder, ['worktree', 'list', '--porcelain']);
  if (out === null) return [];
  const trees: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.startsWith('worktree ')) continue;
    trees.push(await real(line.slice('worktree '.length).trim()));
  }
  return trees;
}

export interface ResolveInput {
  /** The working folder (any form: it is made real here). */
  readonly folder: string;
  /** This machine's links on the server in use (./sessions.ts › `links`). */
  readonly local: readonly FolderLink[];
  /** The server's links (`listCodeFolderLinks`), when it was asked. */
  readonly remote?: readonly FolderLink[];
  /** Git's answer, when the caller already has it (else git is asked). */
  readonly git?: GitCheckout | null;
  /** The person's home folder (default: the real `os.homedir()`): never an ancestor link. */
  readonly home?: string;
  /** Tests' negative control only. */
  readonly options?: ResolveFolderOptions;
}

/** The project, its root in this checkout and the focus of `folder`, or null (no link answers). */
export async function resolveFolder(input: ResolveInput): Promise<FolderResolution | null> {
  const folder = await real(input.folder);
  const links: FolderLink[] = [];
  for (const link of [...(input.remote ?? []), ...input.local])
    links.push({ ...link, folder: await real(link.folder) });
  // An exact link of this machine's beats the server's on the same folder (the person chose it here).
  const byFolder = new Map<string, FolderLink>();
  for (const link of links) byFolder.set(link.folder, link);
  const gitPlace = input.git === undefined ? await gitCheckoutOf(folder) : input.git;
  const home = await real(input.home ?? os.homedir());
  return resolveFolderLink([...byFolder.values()], folder, gitPlace, { home, ...input.options });
}
