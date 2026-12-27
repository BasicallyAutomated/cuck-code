/**
 * A small in-memory git over a MemoryFs: commits (whole-tree snapshots), branches, a staging index, status,
 * diffs, log — enough for the protocol's git tools to behave like git on the cases the conformance suite and the
 * mock agent use. Shas are SHA-256 of the commit's content cut to 40 hex digits (deterministic).
 */
import { diffHunks } from '../lib/diff.ts';
import { sha256Hex } from '../lib/sha256.ts';
import { decodeText } from '../lib/text.ts';
import { ToolFailure } from '../protocol/errors.ts';
import type {
  GitBranchCreateInput,
  GitBranchListOutput,
  GitBranchOutput,
  GitCommit,
  GitCommitInput,
  GitCommitOutput,
  GitDiffFile,
  GitDiffInput,
  GitDiffOutput,
  GitFileState,
  GitLogInput,
  GitLogOutput,
  GitStatusFile,
  GitStatusOutput,
} from '../protocol/tools.ts';
import type { HostGit } from '../host/types.ts';
import { walk } from '../host/walk.ts';
import type { MemoryFs } from './fs.ts';

type Tree = ReadonlyMap<string, Uint8Array>;

interface StoredCommit {
  readonly commit: GitCommit;
  readonly parent: string | null;
  readonly tree: Tree;
}

export interface MemoryGitOptions {
  /** `Name <email>`. */
  readonly author?: string;
  /** Commit the fixture's files as the first commit (default true). */
  readonly initialCommit?: string | null;
  readonly branch?: string;
  readonly now?: () => number;
}

function same(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function text(data: Uint8Array | undefined): string {
  if (data === undefined) return '';
  const decoded = decodeText(data);
  return decoded.binary ? '' : decoded.text;
}

function isBinary(data: Uint8Array | undefined): boolean {
  return data !== undefined && decodeText(data).binary;
}

export class MemoryGit implements HostGit {
  readonly #fs: MemoryFs;
  readonly #author: string;
  readonly #now: () => number;
  readonly #commits = new Map<string, StoredCommit>();
  readonly #branches = new Map<string, string | null>();
  #head: string;
  #index: Map<string, Uint8Array>;

  constructor(fs: MemoryFs, options: MemoryGitOptions = {}) {
    this.#fs = fs;
    this.#author = options.author ?? 'Mock Developer <dev@example.com>';
    this.#now = options.now ?? (() => 0);
    this.#head = options.branch ?? 'main';
    this.#branches.set(this.#head, null);
    this.#index = new Map();
    const message = options.initialCommit === undefined ? 'Initial commit' : options.initialCommit;
    if (message !== null) {
      // Synchronous seed: the fixture's files as they are.
      this.#index = new Map(fs.files());
      this.#commitIndex(message);
    }
  }

  get #headSha(): string | null {
    return this.#branches.get(this.#head) ?? null;
  }

  #tree(sha: string | null): Tree {
    return sha === null ? new Map() : (this.#commits.get(sha)?.tree ?? new Map());
  }

  #resolveRef(ref: string | undefined): string | null {
    if (ref === undefined || ref === 'HEAD') return this.#headSha;
    if (this.#branches.has(ref)) return this.#branches.get(ref) ?? null;
    for (const sha of this.#commits.keys()) if (sha.startsWith(ref) && ref.length >= 4) return sha;
    throw new ToolFailure('git_error', `unknown revision ${ref}`, { stderr: `fatal: bad revision '${ref}'` });
  }

  /** The working tree, as git sees it (ignored files left out). */
  async #worktree(): Promise<Map<string, Uint8Array>> {
    const out = new Map<string, Uint8Array>();
    const files = this.#fs.files();
    for await (const entry of walk(this.#fs, '.', {
      includeHidden: true,
      respectGitignore: true,
      signal: new AbortController().signal,
    })) {
      const data = files.get(entry.rel);
      if (data) out.set(entry.rel, data);
    }
    // Tracked files stay visible even when a .gitignore matches them.
    for (const path of this.#index.keys()) {
      const data = files.get(path);
      if (data) out.set(path, data);
    }
    return out;
  }

  #commitIndex(message: string): GitCommit {
    const parent = this.#headSha;
    const date = new Date(this.#now()).toISOString();
    const listing = [...this.#index].sort(([a], [b]) => (a < b ? -1 : 1));
    const content = [
      parent ?? '',
      message,
      date,
      ...listing.map(([path, data]) => `${path}:${sha256Hex(data)}`),
      String(this.#commits.size),
    ].join('\n');
    const sha = sha256Hex(new TextEncoder().encode(content)).slice(0, 40);
    const [subject = '', ...rest] = message.split('\n');
    const commit: GitCommit = {
      sha,
      shortSha: sha.slice(0, 7),
      subject,
      body: rest.join('\n').trim(),
      author: this.#author,
      date,
    };
    this.#commits.set(sha, { commit, parent, tree: new Map(this.#index) });
    this.#branches.set(this.#head, sha);
    return commit;
  }

  async status(): Promise<GitStatusOutput> {
    const head = this.#tree(this.#headSha);
    const worktree = await this.#worktree();
    const paths = new Set([...head.keys(), ...this.#index.keys(), ...worktree.keys()]);
    const files: GitStatusFile[] = [];
    for (const path of [...paths].sort()) {
      const inHead = head.get(path);
      const inIndex = this.#index.get(path);
      const inTree = worktree.get(path);
      let index: GitFileState = 'unmodified';
      let tree: GitFileState = 'unmodified';
      if (inIndex === undefined && inHead === undefined) {
        if (inTree !== undefined) files.push({ path, index: 'untracked', worktree: 'untracked' });
        continue;
      }
      if (!same(inHead, inIndex))
        index = inHead === undefined ? 'added' : inIndex === undefined ? 'deleted' : 'modified';
      if (!same(inIndex, inTree))
        tree = inTree === undefined ? 'deleted' : inIndex === undefined ? 'untracked' : 'modified';
      if (index !== 'unmodified' || tree !== 'unmodified') files.push({ path, index, worktree: tree });
    }
    return {
      branch: this.#head,
      head: this.#headSha,
      upstream: null,
      ahead: 0,
      behind: 0,
      files,
      clean: files.length === 0,
    };
  }

  async diff(input: GitDiffInput, contextLines: number): Promise<GitDiffOutput> {
    let before: Tree;
    let after: Tree;
    if (input.base !== undefined) {
      before = this.#tree(this.#resolveRef(input.base));
      after = await this.#worktree();
    } else if (input.staged === true) {
      before = this.#tree(this.#headSha);
      after = this.#index;
    } else {
      before = this.#index;
      after = await this.#worktree();
    }
    const scope = input.path === undefined || input.path === '.' ? null : input.path;
    const paths = [...new Set([...before.keys(), ...after.keys()])]
      .filter((path) => scope === null || path === scope || path.startsWith(`${scope}/`))
      .sort();
    const files: GitDiffFile[] = [];
    for (const path of paths) {
      const a = before.get(path);
      const b = after.get(path);
      if (same(a, b)) continue;
      const binary = isBinary(a) || isBinary(b);
      files.push({
        path,
        status: a === undefined ? 'added' : b === undefined ? 'deleted' : 'modified',
        binary,
        hunks: binary ? [] : diffHunks(text(a), text(b), contextLines),
      });
    }
    return { files, truncated: false };
  }

  async commit(input: GitCommitInput): Promise<GitCommitOutput> {
    const worktree = await this.#worktree();
    if (input.paths === undefined) this.#index = new Map(worktree);
    else {
      for (const path of input.paths) {
        const data = worktree.get(path);
        if (data) this.#index.set(path, data);
        else if (this.#index.has(path)) this.#index.delete(path);
        else throw new ToolFailure('git_error', `pathspec '${path}' did not match any files`);
      }
    }
    const head = this.#tree(this.#headSha);
    const changed =
      head.size !== this.#index.size || [...this.#index].some(([path, data]) => !same(head.get(path), data));
    if (!changed && input.allowEmpty !== true) {
      throw new ToolFailure('git_error', 'nothing to commit', { stderr: 'nothing to commit, working tree clean' });
    }
    return { commit: this.#commitIndex(input.message), branch: this.#head };
  }

  branches(): Promise<GitBranchListOutput> {
    const branches = [...this.#branches]
      .map(([name, sha]) => ({ name, current: name === this.#head, head: sha ?? '' }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    return Promise.resolve({ current: this.#head, branches });
  }

  async createBranch(input: GitBranchCreateInput): Promise<GitBranchOutput> {
    if (this.#branches.has(input.name)) {
      throw new ToolFailure('git_error', `a branch named '${input.name}' already exists`);
    }
    const sha = this.#resolveRef(input.from);
    this.#branches.set(input.name, sha);
    if (input.switch === true) return this.switchBranch(input.name);
    return { name: input.name, head: sha ?? '', current: false };
  }

  async switchBranch(name: string): Promise<GitBranchOutput> {
    if (!this.#branches.has(name)) throw new ToolFailure('git_error', `invalid reference: ${name}`);
    const status = await this.status();
    if (status.files.some((file) => file.worktree !== 'untracked')) {
      throw new ToolFailure('git_error', 'your local changes would be overwritten by checkout');
    }
    const sha = this.#branches.get(name) ?? null;
    const target = this.#tree(sha);
    const untracked = new Map(
      [...this.#fs.files()].filter(([path]) =>
        status.files.some((file) => file.path === path && file.worktree === 'untracked'),
      ),
    );
    this.#fs.replaceFiles(new Map([...target, ...untracked]));
    this.#index = new Map(target);
    this.#head = name;
    return { name, head: sha ?? '', current: true };
  }

  log(input: GitLogInput, limit: number): Promise<GitLogOutput> {
    const commits: GitCommit[] = [];
    let sha = this.#resolveRef(input.ref);
    const scope = input.path ?? null;
    while (sha !== null && commits.length < limit) {
      const stored = this.#commits.get(sha);
      if (!stored) break;
      const parentTree = this.#tree(stored.parent);
      const touches =
        scope === null ||
        [...new Set([...stored.tree.keys(), ...parentTree.keys()])].some(
          (path) =>
            (path === scope || path.startsWith(`${scope}/`)) && !same(stored.tree.get(path), parentTree.get(path)),
        );
      if (touches) commits.push(stored.commit);
      sha = stored.parent;
    }
    return Promise.resolve({ commits });
  }
}
