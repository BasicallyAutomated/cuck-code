/**
 * Sync and collect's git half (A3.5; DESIGN § Git as a service › Where the repository lives), reached only through
 * `CuckGitService` (bundleBranch, collectBundle): a worker's clone is fetched from the hub and its branch comes back
 * as the explicit collect. The bytes travel as a git bundle (server/features/machines/sync.ts moves them); here the
 * bundle is made, and a collected one is let in only by the same rules as a commit made on the hub:
 *
 *  - the branch is a lane's, never a protected one (`main` moves only through the merge queue: the service checks it
 *    before it calls in here);
 *  - the bundle carries exactly that branch;
 *  - it only adds commits on top (`conflict` for anything else: a rewrite is not a collect);
 *  - every new commit's first line is a Conventional Commit;
 *  - the secret scan runs over what each new commit adds (a secret added then removed is still in the history);
 *  - then one compare-and-swap moves the branch from the synced commit (`stale` when the hub's moved since). The
 *    commits wait under `refs/cuck/collect/<id>` until then and the ref is dropped either way, so a refused collect
 *    leaves the branch exactly as it was.
 *
 * Paths are relative to the repository's own tree: git runs in the project's sandbox on a server, where hub paths
 * mean nothing.
 */
import { randomUUID } from 'node:crypto';
import { GitServiceError, type SecretHit } from './errors.ts';
import type { MergeOps } from './merge.ts';
import { scanStaged } from './secret-scan.ts';
import { CONVENTIONAL_HEADER } from './trailers.ts';

const SHA = /^[0-9a-f]{40,64}$/;

export interface CollectRequest {
  /** The bundle, relative to the repository's own tree. */
  readonly bundle: string;
  readonly branch: string;
  /** The branch's commit when the worker cloned it (the bundle's prerequisite). */
  readonly expected: string;
}

export interface Collected {
  readonly head: string;
  /** The commits the collect added, oldest first. */
  readonly commits: readonly string[];
}

/** Writes `branch` with its whole history as a bundle at `bundle` (relative to the repository's tree). */
export async function bundleBranch(ops: MergeOps, branch: string, bundle: string): Promise<{ readonly head: string }> {
  const head = await ops.resolve(`refs/heads/${branch}`);
  if (head === null) throw new GitServiceError('invalid_branch', `no such branch: ${branch}`);
  await ops.git(ops.repoRoot, ['bundle', 'create', '--quiet', bundle, `refs/heads/${branch}`]);
  return { head };
}

/** What `commit` adds against its first parent (every collected commit has one: it sits on top of `expected`). */
async function secretsIn(ops: MergeOps, commit: string): Promise<SecretHit[]> {
  const range = [`${commit}^1`, commit, '--'];
  const flags = ['--no-color', '--no-ext-diff', '--no-renames'];
  const patch = await ops.git(ops.repoRoot, ['diff', ...flags, '-U0', ...range]);
  const added = (await ops.git(ops.repoRoot, ['diff', ...flags, '--name-only', '-z', '--diff-filter=AR', ...range]))
    .split('\0')
    .filter(Boolean);
  return scanStaged(patch, added);
}

async function admit(ops: MergeOps, request: CollectRequest, incoming: string): Promise<readonly string[]> {
  const forward = await ops.run(ops.repoRoot, ['merge-base', '--is-ancestor', request.expected, incoming]);
  if (forward.code !== 0)
    throw new GitServiceError('conflict', 'the collect rewrites the branch; only commits on top are collected');
  const commits = (await ops.git(ops.repoRoot, ['rev-list', '--reverse', `${request.expected}..${incoming}`]))
    .split('\n')
    .filter(Boolean);
  for (const commit of commits) {
    const header = (await ops.git(ops.repoRoot, ['show', '-s', '--format=%s', commit])).trim();
    if (!CONVENTIONAL_HEADER.test(header))
      throw new GitServiceError('invalid_message', `commit ${commit.slice(0, 12)} is not a Conventional Commit`);
    const findings = await secretsIn(ops, commit);
    if (findings.length > 0) {
      const where = findings.map((hit) => `${hit.file}${hit.line > 0 ? `:${String(hit.line)}` : ''} (${hit.rule})`);
      throw new GitServiceError(
        'secret_found',
        `commit ${commit.slice(0, 12)} holds what looks like a secret, nothing was collected: ${where.join(', ')}`,
        { findings },
      );
    }
  }
  return commits;
}

/**
 * Lets `incoming`, a commit already in the repository (a hub tree's work saved as a WIP commit, devices D6), onto
 * `branch` by the same rules as a bundle: only commits on top of `expected`, each a Conventional Commit, each through
 * the secret scan, then one compare-and-swap.
 */
export async function collectCommit(
  ops: MergeOps,
  request: { readonly branch: string; readonly expected: string; readonly incoming: string },
): Promise<Collected> {
  if (!SHA.test(request.expected) || !SHA.test(request.incoming))
    throw new GitServiceError('invalid_branch', 'a collect names full commits');
  const commits = await admit(
    ops,
    { bundle: '', branch: request.branch, expected: request.expected },
    request.incoming,
  );
  const moved = await ops.run(ops.repoRoot, [
    'update-ref',
    '-m',
    'cuck: save a working tree',
    `refs/heads/${request.branch}`,
    request.incoming,
    request.expected,
  ]);
  if (moved.code !== 0) throw new GitServiceError('stale', `${request.branch} moved since it was read`);
  return { head: request.incoming, commits };
}

/** Lets a worker's bundle of `expected..branch` into the hub's branch, or refuses it and changes nothing. */
export async function collectBundle(ops: MergeOps, request: CollectRequest): Promise<Collected> {
  if (!SHA.test(request.expected)) throw new GitServiceError('invalid_branch', 'a collect names the synced commit');
  if ((await ops.run(ops.repoRoot, ['bundle', 'verify', '--quiet', request.bundle])).code !== 0)
    throw new GitServiceError('git_error', 'the bundle is not a bundle of this repository');
  const heads = (await ops.git(ops.repoRoot, ['bundle', 'list-heads', request.bundle]))
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '));
  const [only] = heads;
  if (heads.length !== 1 || only?.[1] !== `refs/heads/${request.branch}` || !SHA.test(only[0] ?? ''))
    throw new GitServiceError('invalid_branch', `the bundle must carry exactly ${request.branch}`);
  const incoming = only[0] ?? '';
  if ((await ops.listWorktrees()).some((tree) => tree.branch === request.branch))
    throw new GitServiceError('conflict', `${request.branch} is checked out on the hub; its tree would not follow`);
  const quarantine = `refs/cuck/collect/${randomUUID()}`;
  try {
    await ops.git(ops.repoRoot, [
      '-c',
      'transfer.fsckObjects=true',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      request.bundle,
      `+refs/heads/${request.branch}:${quarantine}`,
    ]);
    if ((await ops.resolve(quarantine)) !== incoming) throw new GitServiceError('git_error', 'the bundle changed');
    const commits = await admit(ops, request, incoming);
    const moved = await ops.run(ops.repoRoot, [
      'update-ref',
      '-m',
      'cuck: collect from a worker',
      `refs/heads/${request.branch}`,
      incoming,
      request.expected,
    ]);
    if (moved.code !== 0)
      throw new GitServiceError('stale', `${request.branch} moved on the hub since the worker cloned it; sync again`);
    return { head: incoming, commits };
  } finally {
    await ops.run(ops.repoRoot, ['update-ref', '-d', quarantine]);
  }
}
