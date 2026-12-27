/**
 * A git folder's history and uncommitted work for the transfer (D14; src/api/contract/claude-transfer.ts ›
 * ClaudeTransferGit). Read only on the repository: every command run there only reads (`GIT_OPTIONAL_LOCKS=0` keeps
 * `git status` from refreshing the index), and everything new is written in a scratch repository under a temporary
 * folder, which the bundle is made from:
 *
 *  - the secret scan runs over what every commit adds (`git log --all -p`, the one rule set the commit scan uses:
 *    server/features/git/secret-scan.ts), and over HEAD's whole tree; a hit is named by commit, path and rule, never
 *    its value;
 *  - nothing found (or `--keep-history`): the scratch repository fetches every local branch and tag from a bundle of
 *    the repository (`history: kept`); otherwise it holds ONE new commit with HEAD's tree (`head_only`), made through a
 *    temporary alternates link that a repack then cuts, unless HEAD itself holds what the scan found: then no git
 *    travels at all and the import makes its own commit after its own scan, as before;
 *  - uncommitted work (modified, deleted and untracked files, not ignored) is staged from the repository's working tree
 *    into a temporary index of the scratch repository and committed on CLAUDE_TRANSFER_UNCOMMITTED_BRANCH on top of
 *    HEAD, so `main` stays the real HEAD; the scan runs over that commit too.
 *
 * The answer is the manifest's `git` (its `bundle` null: the repository travels with the folder import, ./project.ts)
 * and the bundle of the scratch repository (`git bundle --all`). Paths with spaces are passed as arguments, never
 * through a shell.
 */
import { execFile, spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  type ClaudeTransferGit,
  type ClaudeTransferHistoryFinding,
} from '../../../../src/api/contract/index.ts';
import { scanStaged } from '../../../../server/features/git/secret-scan.ts';

/** The message of the one commit a `head_only` repository holds. */
export const HEAD_ONLY_MESSAGE = 'chore(import): imported from its last commit (history not carried)';
/** The message of the uncommitted work's commit. */
export const UNCOMMITTED_MESSAGE = 'chore(transfer): uncommitted work carried from Claude Code';
/** A findings list this long is enough to name the problem; the rest are counted, not listed. */
const MAX_FINDINGS = 50;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface GitTransferOptions {
  readonly keepHistory: boolean;
  readonly uncommitted: boolean;
  /** The most the bundle may weigh (the folder import's bound). */
  readonly maxBytes: number;
}

export interface GitTransfer {
  /** The manifest's `git` (`bundle` null: the repository travels with the folder import). */
  readonly git: ClaudeTransferGit;
  /** The scratch repository as a bundle (every branch and tag, HEAD), or null when no git travels. */
  readonly bundle: Buffer | null;
  /** HEAD's own tree holds what the scan found: no git travels; the import scans and commits the files itself. */
  readonly secretAtHead: boolean;
  /** The uncommitted work holds what the scan found, so it was left behind (`--keep-history` carries it). */
  readonly uncommittedRefused: readonly ClaudeTransferHistoryFinding[];
}

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const READ_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } as const;

function git(cwd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.quotePath=false', ...args],
      { cwd, maxBuffer: 1024 ** 3, env: { ...process.env, ...READ_ENV, ...env }, windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

async function must(cwd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<string> {
  const ran = await git(cwd, args, env);
  if (ran.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${ran.stderr.trim().slice(0, 400)}`);
  return ran.stdout;
}

const lines = (text: string): string[] => text.split('\n').filter((line) => line.trim() !== '');

/** The paths a `-U0` patch adds (`--- /dev/null` then `+++ b/<path>`), for the secret-file names rule. */
function addedPaths(patch: string): string[] {
  const out: string[] = [];
  const rows = patch.split('\n');
  for (let index = 1; index < rows.length; index += 1)
    if (rows[index - 1] === '--- /dev/null' && rows[index]?.startsWith('+++ b/') === true)
      out.push((rows[index] ?? '').slice('+++ b/'.length).replace(/\t$/, ''));
  return out;
}

/** The scan's hits in one patch, as findings of `commit` (one per path and rule). */
function findingsIn(commit: string, patch: string): ClaudeTransferHistoryFinding[] {
  const seen = new Set<string>();
  const out: ClaudeTransferHistoryFinding[] = [];
  for (const hit of scanStaged(patch.replace(/\t$/gm, ''), addedPaths(patch))) {
    const key = `${hit.file}\u0000${hit.rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ commit, path: hit.file, rule: hit.rule });
  }
  return out;
}

/**
 * What every commit of HEAD and every local branch and tag adds, merges included (against their first parent), scanned
 * commit by commit (streamed, never held whole).
 */
export function scanHistory(repo: string): Promise<ClaudeTransferHistoryFinding[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'git',
      [
        '-c',
        'core.quotePath=false',
        'log',
        // The revisions the bundle carries and the commit count reads: HEAD too (a detached HEAD's commits travel).
        'HEAD',
        '--branches',
        '--tags',
        // A merge's own diff (against its first parent): a line added in a conflict's resolution is in no other patch.
        '--diff-merges=first-parent',
        '-p',
        '-U0',
        '--no-color',
        '--no-ext-diff',
        '--no-renames',
        '--no-textconv',
        '--format=%x01%H',
      ],
      { cwd: repo, env: { ...process.env, ...READ_ENV }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    );
    const findings: ClaudeTransferHistoryFinding[] = [];
    let commit: string | null = null;
    let patch: string[] = [];
    const flush = (): void => {
      if (commit !== null && patch.length > 0) findings.push(...findingsIn(commit, patch.join('\n')));
      patch = [];
    };
    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.on('line', (line) => {
      if (line.startsWith('\u0001')) {
        flush();
        commit = line.slice(1).trim();
      } else patch.push(line);
    });
    child.once('error', reject);
    child.once('close', (code) => {
      flush();
      if (code !== 0 && findings.length === 0) reject(new Error(`git log exited ${String(code)}`));
      else resolve(findings);
    });
  });
}

/** What HEAD's whole tree holds that the scan finds (its diff against the empty tree). */
async function scanHead(repo: string, head: string): Promise<ClaudeTransferHistoryFinding[]> {
  const patch = await must(repo, ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', EMPTY_TREE, head]);
  return findingsIn(head, patch);
}

interface Status {
  readonly modified: number;
  readonly deleted: number;
  readonly untracked: number;
}

/** The working tree against HEAD (`git status --porcelain -z`, untracked files listed one by one). */
async function workingStatus(repo: string): Promise<Status> {
  const out = await must(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  let modified = 0;
  let deleted = 0;
  let untracked = 0;
  for (const record of out.split('\0')) {
    if (record.length < 3) continue;
    const code = record.slice(0, 2);
    if (code === '??') untracked += 1;
    else if (code.includes('D')) deleted += 1;
    else modified += 1;
  }
  return { modified, deleted, untracked };
}

/** The repository's own folder's objects and exclude file (a linked worktree's are its common dir's). */
async function gitPaths(repo: string): Promise<{ readonly objects: string; readonly exclude: string }> {
  const objects = (await must(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])).trim();
  const exclude = (await must(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).trim();
  return { objects, exclude };
}

/** The author and committer of HEAD, for the commits made in the scratch repository. */
async function identityOf(repo: string, head: string): Promise<Record<string, string>> {
  const out = await must(repo, ['show', '-s', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', head]);
  const [an = 'Transfer', ae = 'transfer@localhost', ad = '', cn = an, ce = ae, cd = ''] = out.trim().split('\0');
  return {
    GIT_AUTHOR_NAME: an,
    GIT_AUTHOR_EMAIL: ae,
    GIT_COMMITTER_NAME: cn,
    GIT_COMMITTER_EMAIL: ce,
    ...(ad === '' ? {} : { GIT_AUTHOR_DATE: ad }),
    ...(cd === '' ? {} : { GIT_COMMITTER_DATE: cd }),
  };
}

/** The repository this one is nested in (the folder above it is inside another work tree), or null. */
async function outerRepo(repo: string): Promise<string | null> {
  const above = path.dirname(repo);
  if (above === repo) return null;
  const ran = await git(above, ['rev-parse', '--show-toplevel']);
  if (ran.code !== 0) return null;
  const top = ran.stdout.trim();
  return top === '' ? null : await realpath(top).catch(() => top);
}

interface Scratch {
  readonly dir: string;
  readonly gitDir: string;
}

/** A scratch repository with every local branch and tag of `repo` (its HEAD the same branch). */
async function scratchWithHistory(repo: string, temp: string, branch: string | null, head: string): Promise<Scratch> {
  const bundle = path.join(temp, 'history.bundle');
  await must(repo, ['bundle', 'create', '--quiet', bundle, 'HEAD', '--branches', '--tags']);
  const dir = path.join(temp, 'scratch');
  await must(temp, ['init', '--quiet', '--template=', `--initial-branch=${branch ?? 'main'}`, dir]);
  await must(dir, [
    'fetch',
    '--quiet',
    '--update-head-ok',
    '--no-auto-gc',
    bundle,
    '+refs/heads/*:refs/heads/*',
    '+refs/tags/*:refs/tags/*',
  ]);
  if (branch === null) {
    const taken = (await git(dir, ['rev-parse', '--verify', '-q', 'refs/heads/main'])).code === 0;
    const name = taken ? 'claude-transfer/head' : 'main';
    await must(dir, ['update-ref', `refs/heads/${name}`, head]);
    await must(dir, ['symbolic-ref', 'HEAD', `refs/heads/${name}`]);
  }
  await rm(bundle, { force: true });
  return { dir, gitDir: path.join(dir, '.git') };
}

/** A scratch repository holding ONE commit with HEAD's tree (the objects copied through a temporary alternates link). */
async function scratchHeadOnly(
  repo: string,
  temp: string,
  branch: string | null,
  head: string,
  identity: Record<string, string>,
): Promise<Scratch> {
  const { objects } = await gitPaths(repo);
  const dir = path.join(temp, 'scratch');
  const name = branch ?? 'main';
  await must(temp, ['init', '--quiet', '--template=', `--initial-branch=${name}`, dir]);
  const alternates = path.join(dir, '.git', 'objects', 'info', 'alternates');
  await mkdir(path.dirname(alternates), { recursive: true });
  await writeFile(alternates, `${objects}\n`);
  const tree = (await must(repo, ['rev-parse', `${head}^{tree}`])).trim();
  const commit = (await must(dir, ['commit-tree', tree, '-m', HEAD_ONLY_MESSAGE], identity)).trim();
  await must(dir, ['update-ref', `refs/heads/${name}`, commit]);
  await must(dir, ['repack', '-a', '-d', '-q']);
  await rm(alternates, { force: true });
  // Every object is now the scratch repository's own (this fails if the repack left one behind).
  await must(dir, ['rev-list', '--objects', '--all', '--quiet']);
  return { dir, gitDir: path.join(dir, '.git') };
}

/** The repository's uncommitted work as a commit on the uncommitted branch of the scratch repository, or null. */
async function commitUncommitted(
  repo: string,
  scratch: Scratch,
  temp: string,
  identity: Record<string, string>,
): Promise<{ readonly commit: string; readonly lines: number; readonly patch: string } | null> {
  const { exclude } = await gitPaths(repo);
  // The repository's own exclude rules decide what is untracked-and-ignored (its .gitignore files are in the tree).
  await mkdir(path.join(scratch.gitDir, 'info'), { recursive: true });
  await copyFile(exclude, path.join(scratch.gitDir, 'info', 'exclude')).catch(() => undefined);
  const env = { ...identity, GIT_INDEX_FILE: path.join(temp, 'uncommitted.index') };
  const into = ['--git-dir', scratch.gitDir, '--work-tree', repo];
  await must(repo, [...into, 'read-tree', 'HEAD'], env);
  await must(repo, [...into, 'add', '--all', '--', '.'], env);
  const tree = (await must(repo, [...into, 'write-tree'], env)).trim();
  const headTree = (await must(scratch.dir, ['rev-parse', 'HEAD^{tree}'])).trim();
  if (tree === headTree) return null;
  const commit = (
    await must(scratch.dir, ['commit-tree', tree, '-p', 'HEAD', '-m', UNCOMMITTED_MESSAGE], identity)
  ).trim();
  await must(scratch.dir, ['update-ref', `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}`, commit]);
  let changed = 0;
  for (const row of lines(await must(scratch.dir, ['diff', '--numstat', '--no-renames', 'HEAD', commit]))) {
    const [added = '0', removed = '0'] = row.split('\t');
    changed += (Number(added) || 0) + (Number(removed) || 0);
  }
  const patch = await must(scratch.dir, ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', 'HEAD', commit]);
  return { commit, lines: changed, patch };
}

async function bundleOf(scratch: Scratch, temp: string): Promise<Buffer> {
  const file = path.join(temp, 'repo.bundle');
  await must(scratch.dir, ['bundle', 'create', '--quiet', file, '--all']);
  return readFile(file);
}

/**
 * The repository's git for the transfer, or null when `repo` is no git work tree's top folder or has no commit (the
 * folder import then walks it, as before).
 */
export async function prepareGitTransfer(repo: string, options: GitTransferOptions): Promise<GitTransfer | null> {
  const top = await git(repo, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) return null;
  const real = await realpath(repo).catch(() => repo);
  if ((await realpath(top.stdout.trim()).catch(() => top.stdout.trim())) !== real) return null;
  const headRan = await git(repo, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (headRan.code !== 0) return null;
  const head = headRan.stdout.trim();
  const branchRan = await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branch = branchRan.code === 0 && branchRan.stdout.trim() !== '' ? branchRan.stdout.trim() : null;
  const branches = lines(await must(repo, ['for-each-ref', '--format=%(refname)', 'refs/heads'])).length;
  const tags = lines(await must(repo, ['for-each-ref', '--format=%(refname)', 'refs/tags'])).length;
  const commits = Number((await must(repo, ['rev-list', '--count', '--branches', '--tags', 'HEAD'])).trim()) || 0;
  const nestedIn = await outerRepo(real);
  const shallow = (await must(repo, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
  const all = shallow ? [] : await scanHistory(repo);
  const findings = all.slice(0, MAX_FINDINGS);
  const status = await workingStatus(repo);
  const dirty = status.modified + status.deleted + status.untracked > 0;
  const identity = await identityOf(repo, head);
  const temp = await mkdtemp(path.join(os.tmpdir(), 'cuck-transfer-git-'));
  try {
    let mode: 'kept' | 'head_only' = shallow
      ? 'head_only'
      : all.length === 0 || options.keepHistory
        ? 'kept'
        : 'head_only';
    let reason: ClaudeTransferGit['history']['reason'] = shallow
      ? 'unavailable'
      : mode === 'kept'
        ? null
        : 'secret_found';
    const secretAtHead = mode === 'head_only' && reason === 'secret_found' && (await scanHead(repo, head)).length > 0;
    const answer = (
      bundle: Buffer | null,
      uncommitted: ClaudeTransferGit['uncommitted'],
      refused: readonly ClaudeTransferHistoryFinding[] = [],
    ): GitTransfer => ({
      git: {
        bundle: null,
        head: { branch, commit: head },
        history: { mode, reason, branches, tags, commits, findings },
        uncommitted,
        nestedIn,
      },
      bundle,
      secretAtHead,
      uncommittedRefused: refused,
    });
    if (secretAtHead) return answer(null, null);
    const build = async (): Promise<{
      scratch: Scratch;
      carried: GitTransfer['git']['uncommitted'];
      refused: ClaudeTransferHistoryFinding[];
    }> => {
      await rm(path.join(temp, 'scratch'), { recursive: true, force: true });
      const scratch =
        mode === 'kept'
          ? await scratchWithHistory(repo, temp, branch, head)
          : await scratchHeadOnly(repo, temp, branch, head, identity);
      if (!options.uncommitted || !dirty) return { scratch, carried: null, refused: [] };
      const work = await commitUncommitted(repo, scratch, temp, identity);
      if (work === null) return { scratch, carried: null, refused: [] };
      const hits = findingsIn(work.commit, work.patch);
      if (hits.length > 0 && !options.keepHistory) {
        await must(scratch.dir, ['update-ref', '-d', `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}`]);
        return { scratch, carried: null, refused: hits };
      }
      return {
        scratch,
        carried: {
          branch: CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
          commit: work.commit,
          ...status,
          lines: work.lines,
        },
        refused: [],
      };
    };
    let built: Awaited<ReturnType<typeof build>>;
    try {
      built = await build();
    } catch {
      if (mode === 'head_only') return answer(null, null);
      mode = 'head_only';
      reason = 'unavailable';
      built = await build();
    }
    let bundle = await bundleOf(built.scratch, temp);
    if (bundle.length > options.maxBytes && mode === 'kept') {
      mode = 'head_only';
      reason = 'too_large';
      built = await build();
      bundle = await bundleOf(built.scratch, temp);
    }
    if (bundle.length > options.maxBytes) return answer(null, null);
    return answer(bundle, built.carried, built.refused);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
