/**
 * `CuckGitService` (A2.20; DESIGN § Worktrees, git and agents › Git as a service): the single sink for every git
 * write on a project. Agents reach git only through its tools (packages/agent-runtime/src/tools/git), the lanes
 * through it (server/features/lanes), people through the IDE's git panel. It implements the runtime's `GitPort`.
 *
 *  - Worktrees: one per lane, under `worktreesDir` (local disk, never NFS: `<WORKTREES_ROOT>/<projectId>`, devices
 *    D2), sharing the repository's objects; every one made or removed here is recorded in the working-tree registry
 *    (`trees`, server/features/machines/trees) unless the caller says it is transient (made and removed at once).
 *  - Commits, in this order: the branch is not protected (never straight to `main`: only the merge queue moves it,
 *    `advanceAfterGate`), the message is a Conventional Commit, the changes are staged, the project's pre-commit
 *    hook runs (`git hook run pre-commit`), the secret scan runs over what is staged (after the hook, which may
 *    restage), and only then the commit, with the provenance trailers and the person as co-author (./trailers.ts).
 *    A refusal leaves the index as it was before the call.
 *  - Sync and collect (A3.5, ./collect.ts); compare for the review view and push to an outside remote (A2b.10,
 *    ./compare.ts, ./push.ts). Checkpoints are the tool host's (packages/tool-host/src/node/checkpoints.ts).
 *  - Git runs through a `GitRunner` (./runner.ts): this machine locally, the project's sandbox on a server.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { GitPort, Worktree } from '../../../packages/agent-runtime/src/ports.ts';
import type { LedgerContext } from '../../../packages/agent-runtime/src/types.ts';
import { worktreeFolderName } from '../../../src/api/contract/worktrees.ts';
import { bundleBranch, collectBundle, collectCommit, type Collected, type CollectRequest } from './collect.ts';
import { compare, type Comparison } from './compare.ts';
import { GitServiceError } from './errors.ts';
import * as merge from './merge.ts';
import { BranchPush, type PushDeps, type PushRequest, type PushResult } from './push.ts';
import { realFolder, sameFolder } from './real-path.ts';
import type { GitRunOptions } from './runner.ts';
import { scanStaged } from './secret-scan.ts';
import type { BlameLine, CommitRequest, CuckGitServiceOptions, TreeOwnerRefs } from './types.ts';
import { CONVENTIONAL_HEADER, provenanceOf, withTrailers, type Person } from './trailers.ts';

export type { Collected, CollectRequest } from './collect.ts';
export type { ConflictResolver, GateVerdict } from './merge.ts';
export type { BlameLine, CommitRequest, CuckGitServiceOptions, TreeOwnerRefs, TreeRegistryHook } from './types.ts';

const DEFAULT_AGENT: Person = { name: 'Agent', email: 'agent@cuck.invalid' };
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock(?:\/|$))[A-Za-z0-9._/-]{1,200}(?<![./])$/;
const SHA = /^[0-9a-f]{40,64}$/;

export class CuckGitService implements GitPort {
  readonly #options: CuckGitServiceOptions;
  readonly #protected: ReadonlySet<string>;
  readonly #agent: Person;

  constructor(options: CuckGitServiceOptions) {
    this.#options = options;
    this.#protected = new Set(options.protectedBranches ?? ['main', 'master']);
    this.#agent = options.agent ?? DEFAULT_AGENT;
  }

  get repoRoot(): string {
    return this.#options.repoRoot;
  }

  isProtected(branch: string): boolean {
    return this.#protected.has(branch);
  }

  async #run(cwd: string, args: readonly string[], options?: GitRunOptions) {
    return this.#options.runner.run(cwd, args, options);
  }

  async #git(cwd: string, args: readonly string[], options?: GitRunOptions): Promise<string> {
    const run = await this.#run(cwd, args, options);
    if (run.code === 0) return run.stdout;
    throw new GitServiceError('git_error', `git ${args[0] ?? ''} failed`, { stderr: run.stderr.trim() });
  }

  #checkBranch(branch: string): void {
    if (!BRANCH.test(branch)) throw new GitServiceError('invalid_branch', `not a branch name: ${branch}`);
    if (this.#protected.has(branch)) {
      throw new GitServiceError('protected_branch', `${branch} moves only through the merge queue`);
    }
  }

  /** The commit a ref or sha names, or null. */
  async resolve(ref: string, cwd = this.#options.repoRoot): Promise<string | null> {
    if (ref.startsWith('-')) return null;
    const run = await this.#run(cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    return run.code === 0 ? run.stdout.trim() : null;
  }

  // ── worktrees ─────────────────────────────────────────────────────────────────────────────────────

  async addWorktree(request: {
    readonly branch: string;
    readonly base: string;
    readonly ledger: LedgerContext;
    /** What it is for (devices D5); default `crew` for a session's tree, `task` otherwise. */
    readonly purpose?: TreeOwnerRefs['purpose'];
    /** Made and removed at once (a branch made through a tree): not recorded. */
    readonly transient?: boolean;
  }): Promise<Worktree> {
    this.#checkBranch(request.branch);
    const base = await this.resolve(request.base);
    if (base === null) throw new GitServiceError('invalid_branch', `no such base: ${request.base}`);
    const dir = path.join(this.#options.worktreesDir, worktreeFolderName(request.branch));
    await this.#git(this.#options.repoRoot, ['worktree', 'add', '-b', request.branch, dir, base]);
    if (request.transient !== true) {
      const session = 'sessionId' in request.ledger ? request.ledger.sessionId : null;
      await this.#record(() =>
        this.#options.trees?.added({
          path: dir,
          branch: request.branch,
          head: base,
          purpose: request.purpose ?? (session === null ? 'task' : 'crew'),
          laneId: null,
          sessionId: session,
        }),
      );
    }
    return { path: dir, branch: request.branch, head: base };
  }

  /**
   * A tree of a branch that exists already (a person's working tree on the hub, devices D2), recorded like
   * `addWorktree`'s. Refused for a protected branch and for one checked out in another tree (git's own rule).
   */
  async checkoutWorktree(branch: string, purpose: TreeOwnerRefs['purpose']): Promise<Worktree> {
    this.#checkBranch(branch);
    const head = await this.resolve(`refs/heads/${branch}`);
    if (head === null) throw new GitServiceError('invalid_branch', `no such branch: ${branch}`);
    const dir = path.join(this.#options.worktreesDir, worktreeFolderName(branch));
    await this.#git(this.#options.repoRoot, ['worktree', 'add', dir, branch]);
    await this.#record(() =>
      this.#options.trees?.added({ path: dir, branch, head, purpose, laneId: null, sessionId: null }),
    );
    return { path: dir, branch, head };
  }

  /**
   * Moves a hub tree's branch to `onto` when it can fast-forward (devices D4's sync, for a hub tree): answers whether
   * it moved; a protected branch, uncommitted files or commits of its own leave it where it is.
   */
  async fastForwardTree(dir: string, onto: string): Promise<boolean> {
    const tree = await this.#worktree(dir);
    if (tree.branch === '' || this.#protected.has(tree.branch)) return false;
    const target = await this.resolve(onto);
    if (target === null || target === tree.head) return false;
    if ((await this.#run(this.#options.repoRoot, ['merge-base', '--is-ancestor', tree.head, target])).code !== 0)
      return false;
    const run = await this.#run(tree.path, ['merge', '--ff-only', '-q', target]);
    return run.code === 0;
  }

  /** The registry is a record: a failed write is logged by it and never fails the git operation it follows. */
  async #record(write: () => Promise<void> | undefined): Promise<void> {
    try {
      await write();
    } catch {
      // The registry's own reconciliation (the next list of the project's trees) records it then.
    }
  }

  /** The tree at `dir` is held by this lane or session (its record exists only after the tree is made). */
  async ownTree(
    dir: string,
    owner: { readonly laneId: string | null; readonly sessionId: string | null },
  ): Promise<void> {
    await this.#record(() => this.#options.trees?.owned(dir, owner));
  }

  /**
   * Makes `branch` at `base` without a tree (a device tree's branch, devices D4: the device clones it, and its push
   * comes back through `collect`). Refused for a protected branch and for one that exists (`conflict`).
   */
  async createBranch(branch: string, base: string): Promise<{ readonly head: string }> {
    this.#checkBranch(branch);
    const head = await this.resolve(base);
    if (head === null) throw new GitServiceError('invalid_branch', `no such base: ${base}`);
    const zero = '0'.repeat(head.length);
    const made = await this.#run(this.#options.repoRoot, ['update-ref', `refs/heads/${branch}`, head, zero]);
    if (made.code !== 0) throw new GitServiceError('conflict', `${branch} exists already`);
    return { head };
  }

  /** Makes the first of `branches` that is free at `base` (`createBranch`); `conflict` when every one is taken. */
  async createFirstFree(branches: readonly string[], base: string): Promise<string> {
    let last: unknown = new GitServiceError('conflict', 'no branch name to make');
    for (const branch of branches) {
      try {
        await this.createBranch(branch, base);
        return branch;
      } catch (error) {
        if (!(error instanceof GitServiceError) || error.code !== 'conflict') throw error;
        last = error;
      }
    }
    throw last;
  }

  /**
   * Saves a hub tree's uncommitted files as one commit on a new branch, the first free of `branches` (devices D6:
   * `wipBranchCandidates`, `wip/<device>/<branch>` first), through the collect rules (Conventional Commit, the secret
   * scan, a compare-and-swap); the tree's own index, files and branch are not touched. Answers the new branch and its
   * commit, or null when there was nothing to save.
   */
  async saveWip(
    dir: string,
    branches: readonly string[],
    message: string,
  ): Promise<{ readonly head: string; readonly branch: string } | null> {
    for (const branch of branches) this.#checkBranch(branch);
    const tree = await this.#worktree(dir);
    const gitDir = (await this.#git(tree.path, ['rev-parse', '--path-format=absolute', '--git-dir'])).trim();
    const index = { GIT_INDEX_FILE: `${gitDir}/cuck-wip-index` };
    try {
      await this.#git(tree.path, ['read-tree', 'HEAD'], { env: index });
      await this.#git(tree.path, ['add', '-A', '--', '.'], { env: index });
      const written = (await this.#git(tree.path, ['write-tree'], { env: index })).trim();
      const headTree = await this.treeOf(tree.head);
      if (written === headTree) return null;
      const identity = {
        GIT_AUTHOR_NAME: this.#agent.name,
        GIT_AUTHOR_EMAIL: this.#agent.email,
        GIT_COMMITTER_NAME: this.#agent.name,
        GIT_COMMITTER_EMAIL: this.#agent.email,
      };
      const commit = (
        await this.#git(tree.path, ['commit-tree', written, '-p', tree.head, '-m', message], { env: identity })
      ).trim();
      // The first free name (a wip branch is never cleared: an earlier save of this branch keeps its own).
      const branch = await this.createFirstFree(branches, tree.head);
      const saved = await collectCommit(this.#ops(), { branch, expected: tree.head, incoming: commit }).catch(
        async (error: unknown) => {
          // A refused save leaves no empty wip branch behind.
          await this.#run(this.#options.repoRoot, ['update-ref', '-d', `refs/heads/${branch}`, tree.head]);
          throw error;
        },
      );
      return { head: saved.head, branch };
    } finally {
      await rm(index.GIT_INDEX_FILE, { force: true }).catch(() => undefined);
    }
  }

  async listWorktrees(): Promise<readonly Worktree[]> {
    const raw = await this.#git(this.#options.repoRoot, ['worktree', 'list', '--porcelain']);
    const out: Worktree[] = [];
    for (const block of raw.split('\n\n')) {
      let dir: string | null = null;
      let head = '';
      let branch = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('worktree ')) dir = line.slice(9);
        else if (line.startsWith('HEAD ')) head = line.slice(5);
        else if (line.startsWith('branch ')) branch = line.slice(7).replace(/^refs\/heads\//, '');
      }
      if (dir !== null) out.push({ path: dir, branch, head });
    }
    return out;
  }

  /** The worktree `dir` names (the repository's own or one this service made), or `not_a_worktree`. */
  async #worktree(dir: string): Promise<Worktree> {
    // git lists each tree by its real path (./real-path.ts): a symlinked root names the same folder another way.
    const resolved = realFolder(dir);
    const found = (await this.listWorktrees()).find((tree) => realFolder(tree.path) === resolved);
    if (found === undefined) throw new GitServiceError('not_a_worktree', `${dir} is not a worktree of this project`);
    return found;
  }

  async removeWorktree(dir: string, options: { readonly force: boolean }): Promise<void> {
    const tree = await this.#worktree(dir);
    if (sameFolder(tree.path, this.#options.repoRoot)) {
      throw new GitServiceError('not_a_worktree', 'the repository’s own tree is not removed');
    }
    await this.#git(this.#options.repoRoot, ['worktree', 'remove', ...(options.force ? ['--force'] : []), tree.path]);
    await this.#record(() => this.#options.trees?.removed(tree.path));
  }

  /**
   * Deletes a branch whose tree is gone (A5.9: a Best-of-N attempt that was not picked, after its grace period). Refused
   * for a protected branch and for one still checked out in a worktree; `expected` deletes it only while it still
   * points there (`stale` otherwise), so a branch that moved since the caller looked is kept. A branch that is already
   * gone answers `deleted: false`.
   */
  async deleteBranch(
    branch: string,
    options: { readonly expected?: string } = {},
  ): Promise<{ readonly deleted: boolean }> {
    this.#checkBranch(branch);
    const holder = (await this.listWorktrees()).find((tree) => tree.branch === branch);
    if (holder !== undefined) {
      throw new GitServiceError('conflict', `${branch} is checked out in ${holder.path}; remove its tree first`);
    }
    const head = await this.resolve(`refs/heads/${branch}`);
    if (head === null) return { deleted: false };
    if (options.expected !== undefined && options.expected !== head) {
      throw new GitServiceError('stale', `${branch} moved since it was read`);
    }
    // update-ref's old value makes the delete a compare-and-swap against a writer racing this one.
    await this.#git(this.#options.repoRoot, ['update-ref', '-d', `refs/heads/${branch}`, head]);
    return { deleted: true };
  }

  /** A detached checkout of `commit` for a test run (A2.22); `dropSnapshot` removes it. */
  async snapshot(commit: string): Promise<string> {
    if (!SHA.test(commit)) throw new GitServiceError('invalid_branch', 'a snapshot names a full commit id');
    const dir = path.join(this.#options.worktreesDir, `.snap-${commit.slice(0, 12)}-${randomUUID().slice(0, 8)}`);
    await this.#git(this.#options.repoRoot, ['worktree', 'add', '--detach', dir, commit]);
    await this.#record(() =>
      this.#options.trees?.added({
        path: dir,
        branch: `(${commit.slice(0, 12)})`,
        head: commit,
        purpose: 'snapshot',
        laneId: null,
        sessionId: null,
      }),
    );
    return dir;
  }

  /**
   * Removes a snapshot. When git deleted its checkout but not its admin folder under `.git/worktrees` (on NFS a file
   * still open there cannot go: "failed to delete …: Directory not empty", one issue), the snapshot is gone all
   * the same: the leftover admin folder is pruned when it can be, and never fails the caller.
   */
  async dropSnapshot(dir: string): Promise<void> {
    const run = await this.#run(this.#options.repoRoot, ['worktree', 'remove', '--force', dir]);
    if (run.code !== 0) {
      if (existsSync(dir)) throw new GitServiceError('git_error', 'git worktree failed', { stderr: run.stderr.trim() });
      await this.#run(this.#options.repoRoot, ['worktree', 'prune']).catch(() => undefined);
    }
    await this.#record(() => this.#options.trees?.removed(dir));
  }

  // ── reading ───────────────────────────────────────────────────────────────────────────────────────

  /** The branch checked out in the repository's own folder (the canonical main branch, devices D1), or null. */
  async headBranch(): Promise<string | null> {
    const run = await this.#run(this.#options.repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const branch = run.stdout.trim();
    return run.code === 0 && branch !== '' ? branch : null;
  }

  /** A read-only git command in one of this project's trees (the registry reads a tree's status); never a write. */
  async runIn(
    dir: string,
    args: readonly ['status', ...string[]],
  ): Promise<{ readonly code: number | null; readonly stdout: string }> {
    const tree = await this.#worktree(dir);
    const run = await this.#run(tree.path, args);
    return { code: run.code, stdout: run.stdout };
  }

  /** Whether `commit` is reachable from a branch of the repository (an object a refused collect left is not). */
  async reachable(commit: string): Promise<boolean> {
    if (!SHA.test(commit)) return false;
    const run = await this.#run(this.#options.repoRoot, [
      'for-each-ref',
      '--count=1',
      '--contains',
      commit,
      'refs/heads/',
    ]);
    return run.code === 0 && run.stdout.trim() !== '';
  }

  /** Commits in `to` not in `from` (both commits or refs), or null when git cannot count them. */
  async countBetween(from: string, to: string): Promise<number | null> {
    if (from.startsWith('-') || to.startsWith('-')) return null;
    const run = await this.#run(this.#options.repoRoot, ['rev-list', '--count', `${from}..${to}`]);
    return run.code === 0 ? Number(run.stdout.trim()) : null;
  }

  /** The newest commit both have, or null. */
  async mergeBase(a: string, b: string): Promise<string | null> {
    if (a.startsWith('-') || b.startsWith('-')) return null;
    const run = await this.#run(this.#options.repoRoot, ['merge-base', a, b]);
    return run.code === 0 ? run.stdout.trim() : null;
  }

  async aheadBehind(branch: string, base: string): Promise<{ readonly ahead: number; readonly behind: number }> {
    const head = await this.resolve(branch);
    const onto = await this.resolve(base);
    if (head === null || onto === null)
      throw new GitServiceError('invalid_branch', `no such branch: ${branch} / ${base}`);
    const counts = await this.#git(this.#options.repoRoot, [
      'rev-list',
      '--left-right',
      '--count',
      `${onto}...${head}`,
    ]);
    const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
    return { ahead: ahead ?? 0, behind: behind ?? 0 };
  }

  async treeOf(commit: string): Promise<string> {
    return (await this.#git(this.#options.repoRoot, ['rev-parse', `${commit}^{tree}`])).trim();
  }

  /** Files that differ between two commits (root-relative). */
  async changedFiles(from: string, to: string): Promise<readonly string[]> {
    const raw = await this.#git(this.#options.repoRoot, ['diff', '--name-only', '-z', '--no-renames', from, to, '--']);
    return raw.split('\0').filter(Boolean);
  }

  /** Who wrote line `line` of `file` in `worktree`, with the commit's provenance (A2.30). */
  async blame(worktree: string, file: string, line: number): Promise<BlameLine> {
    if (!Number.isInteger(line) || line < 1) throw new GitServiceError('git_error', 'a line number from 1');
    const tree = await this.#worktree(worktree);
    const raw = await this.#git(tree.path, [
      'blame',
      '--porcelain',
      '-L',
      `${String(line)},${String(line)}`,
      '--',
      file,
    ]);
    const sha = raw.split(' ')[0] ?? '';
    if (!SHA.test(sha)) throw new GitServiceError('git_error', 'blame gave no commit');
    if (/^0+$/.test(sha)) return { sha, provenance: provenanceOf('') };
    const message = await this.#git(tree.path, ['show', '-s', '--format=%B', sha]);
    return { sha, provenance: provenanceOf(message) };
  }

  // ── commits ───────────────────────────────────────────────────────────────────────────────────────

  async commit(request: CommitRequest): Promise<{ readonly sha: string }> {
    const tree = await this.#worktree(request.worktree);
    if (tree.branch === '') throw new GitServiceError('invalid_branch', 'a detached tree is not committed to');
    if (this.#protected.has(tree.branch)) {
      throw new GitServiceError('protected_branch', `${tree.branch} moves only through the merge queue`);
    }
    const header = request.message.split('\n')[0] ?? '';
    if (!CONVENTIONAL_HEADER.test(header)) {
      throw new GitServiceError('invalid_message', 'the first line is a Conventional Commit: `type(scope): subject`');
    }
    const cwd = tree.path;
    // The index as it was: a refusal puts it back exactly.
    const before = (await this.#git(cwd, ['write-tree'])).trim();
    const restore = async (): Promise<void> => {
      await this.#git(cwd, ['read-tree', before]);
    };
    const paths = request.paths;
    await this.#git(cwd, paths === null ? ['add', '-A'] : ['add', '-A', '--', ...paths]);
    try {
      if ((await this.#run(cwd, ['diff', '--cached', '--quiet'])).code === 0) {
        throw new GitServiceError('nothing_to_commit', 'there are no changes to commit');
      }
      if (this.#options.runHooks ?? true) {
        const hook = await this.#run(cwd, ['hook', 'run', '--ignore-missing', 'pre-commit']);
        if (hook.code !== 0) {
          const output = `${hook.stdout}${hook.stderr}`.trim().slice(-4000);
          throw new GitServiceError(
            'hook_failed',
            `the project’s pre-commit hook refused the commit: ${output.slice(-500)}`,
            {
              output,
            },
          );
        }
      }
      const diff = await this.#git(cwd, ['diff', '--cached', '--no-color', '--no-ext-diff', '-U0', '--no-renames']);
      const added = (
        await this.#git(cwd, ['diff', '--cached', '--name-only', '-z', '--diff-filter=AR', '--no-renames'])
      )
        .split('\0')
        .filter(Boolean);
      const findings = scanStaged(diff, added);
      if (findings.length > 0) {
        const where = findings.map((hit) => `${hit.file}${hit.line > 0 ? `:${String(hit.line)}` : ''} (${hit.rule})`);
        throw new GitServiceError(
          'secret_found',
          `the changes hold what looks like a secret, nothing was committed: ${where.join(', ')}`,
          { findings },
        );
      }
      const changed = (await this.#git(cwd, ['diff', '--cached', '--name-only', '-z', '--no-renames'])).split('\0');
      const refusal = await this.#options.safety?.({ cwd, changedPaths: changed.filter(Boolean) });
      if (refusal != null) throw new GitServiceError('safety_blocked', refusal);
      const message = withTrailers(
        request.message,
        request.trailers,
        this.#options.person ? [this.#options.person] : [],
      );
      await this.#git(cwd, ['commit', '--no-verify', '-q', '-F', '-'], {
        stdin: message,
        env: {
          GIT_AUTHOR_NAME: this.#agent.name,
          GIT_AUTHOR_EMAIL: this.#agent.email,
          GIT_COMMITTER_NAME: this.#agent.name,
          GIT_COMMITTER_EMAIL: this.#agent.email,
        },
      });
    } catch (error) {
      await restore();
      throw error;
    }
    return { sha: (await this.#git(cwd, ['rev-parse', 'HEAD'])).trim() };
  }

  // ── rebasing and merging: the merge queue's primitives (./merge.ts) ───────────────────────────────

  #ops(): merge.MergeOps {
    return {
      repoRoot: this.#options.repoRoot,
      agent: this.#agent,
      isProtected: (branch) => this.#protected.has(branch),
      run: (cwd, args, options) => this.#run(cwd, args, options),
      git: (cwd, args) => this.#git(cwd, args),
      resolve: (ref) => this.resolve(ref),
      worktree: (dir) => this.#worktree(dir),
      listWorktrees: () => this.listWorktrees(),
      snapshot: (commit) => this.snapshot(commit),
      dropSnapshot: (dir) => this.dropSnapshot(dir),
    };
  }

  rebaseOnto(worktree: string, onto: string): Promise<{ readonly head: string }> {
    return merge.rebaseOnto(this.#ops(), worktree, onto);
  }

  prepareMerge(onto: string, branch: string, message: string, resolve?: merge.ConflictResolver) {
    return merge.prepareMerge(this.#ops(), onto, branch, message, resolve);
  }

  advanceAfterGate(branch: string, sha: string, expected: string, gate: merge.GateVerdict): Promise<void> {
    return merge.advanceAfterGate(this.#ops(), branch, sha, expected, gate);
  }

  /** What `head` changed since it left `base` (the review view, A2b.10; ./compare.ts). Read only. */
  compare(base: string, head: string): Promise<Comparison> {
    return compare(this.#ops(), base, head);
  }

  /** A lane's branch to an explicit outside remote with a credential by reference, or a refusal (./push.ts). */
  push(request: PushRequest, deps: PushDeps): Promise<PushResult> {
    if (!BRANCH.test(request.branch))
      throw new GitServiceError('invalid_branch', `not a branch name: ${request.branch}`);
    return this.pusher().run(request, deps);
  }

  protected pusher(): BranchPush {
    return new BranchPush(this.#ops());
  }

  // ── sync and collect: a worker's clone and the explicit collect (./collect.ts) ───────────────────────

  /** Writes `branch` with its history as a bundle at `bundle` (relative to the repository's tree), for a worker. */
  async bundleBranch(branch: string, bundle: string): Promise<{ readonly head: string }> {
    if (!BRANCH.test(branch)) throw new GitServiceError('invalid_branch', `not a branch name: ${branch}`);
    return bundleBranch(this.#ops(), branch, bundle);
  }

  /**
   * Writes the commits of `branch` past `from` as a bundle at `bundle` (relative to the repository's tree): a device
   * tree's sync (devices D4), which already holds `from`. Answers the branch's commit.
   */
  async bundleRange(branch: string, from: string, bundle: string): Promise<{ readonly head: string }> {
    if (!BRANCH.test(branch)) throw new GitServiceError('invalid_branch', `not a branch name: ${branch}`);
    if (!SHA.test(from)) throw new GitServiceError('invalid_branch', 'a range starts at a full commit id');
    const head = await this.resolve(`refs/heads/${branch}`);
    if (head === null) throw new GitServiceError('invalid_branch', `no such branch: ${branch}`);
    await this.#git(this.#options.repoRoot, [
      'bundle',
      'create',
      '--quiet',
      bundle,
      `refs/heads/${branch}`,
      `^${from}`,
    ]);
    return { head };
  }

  /** Lets a worker's commits on `branch` in (fast-forward from `expected` only), or refuses and changes nothing. */
  async collect(request: CollectRequest): Promise<Collected> {
    this.#checkBranch(request.branch);
    return collectBundle(this.#ops(), request);
  }
}
