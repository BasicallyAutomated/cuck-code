/**
 * git on Node: the `git` binary with an argument array (never a shell), the scrubbed environment, no pager, no
 * prompts, optional locks off; refs are validated by the dispatcher (never an option), paths go after `--`.
 * Porcelain v2 for status, unified diffs parsed for diff (untracked files included as added).
 */
import { spawn } from 'node:child_process';
import { diffHunks, parseUnifiedDiff } from '../lib/diff.ts';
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

const STDERR_CAP = 2_000;

/** One git run's result. */
export interface GitRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
}

/**
 * Runs git somewhere else (a sandbox: the server's code module runs it through the runner, so a repository's
 * config never executes on the hub). `argv` starts with `git`'s own arguments (the binary is the spawner's); `env`
 * is the scrubbed environment plus git's own switches. Rejects with ToolFailure `unsupported` without git.
 */
export type GitSpawn = (
  argv: readonly string[],
  options: {
    readonly env: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
    readonly maxOutputBytes: number;
    /** Written to git's stdin (a commit message), then closed. */
    readonly stdin?: string;
  },
) => Promise<GitRun>;

const STATE: Readonly<Record<string, GitFileState>> = {
  '.': 'unmodified',
  M: 'modified',
  T: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  U: 'conflicted',
};

export interface NodeGitOptions {
  readonly binary?: string;
  /** The scrubbed environment git runs with. */
  readonly env: Readonly<Record<string, string>>;
  readonly maxOutputBytes: number;
  /**
   * Run the repository's commit hooks (default false: `--no-verify`). Hooks are code from the repository; a host
   * that commits for a model should not run them unless the project asks for it.
   */
  readonly runHooks?: boolean;
  /** Run git through this instead of a local process (the root is where the spawner runs it). */
  readonly spawn?: GitSpawn;
}

/**
 * What git needs of the files: the folder it runs in (unused when it runs through a `spawn`) and an untracked file's
 * contents. A `NodeFs` is one; a host whose files are elsewhere (an SSH machine's SFTP) passes its own.
 */
export interface GitFiles {
  readonly root: string;
  readFile(rel: string): Promise<Uint8Array>;
}

export class NodeGit implements HostGit {
  readonly #fs: GitFiles;
  readonly #options: NodeGitOptions;

  constructor(fs: GitFiles, options: NodeGitOptions) {
    this.#fs = fs;
    this.#options = options;
  }

  #run(args: readonly string[], signal: AbortSignal, stdin?: string): Promise<GitRun> {
    if (this.#options.spawn !== undefined) {
      return this.#options.spawn(['-c', 'core.quotepath=off', '-c', 'color.ui=false', '--no-pager', ...args], {
        env: { ...this.#options.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
        signal,
        maxOutputBytes: this.#options.maxOutputBytes * 4,
        ...(stdin === undefined ? {} : { stdin }),
      });
    }
    return new Promise((resolve, reject) => {
      const child = spawn(
        this.#options.binary ?? 'git',
        ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '--no-pager', ...args],
        {
          cwd: this.#fs.root,
          env: { ...this.#options.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
          signal,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      const out: Buffer[] = [];
      let outBytes = 0;
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes <= this.#options.maxOutputBytes * 4) out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < STDERR_CAP) stderr += chunk.toString('utf8');
      });
      child.stdin.on('error', () => {
        // git did not read its input.
      });
      child.stdin.end(stdin ?? '');
      child.once('error', (error) => {
        if ((error as { code?: unknown }).code === 'ENOENT') {
          reject(new ToolFailure('unsupported', 'git is not installed on this host'));
        } else reject(error);
      });
      child.once('close', (code) => {
        resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: stderr.slice(0, STDERR_CAP), code });
      });
    });
  }

  async #git(args: readonly string[], signal: AbortSignal, stdin?: string): Promise<string> {
    const run = await this.#run(args, signal, stdin);
    if (run.code === 0) return run.stdout;
    if (/not a git repository/i.test(run.stderr)) {
      throw new ToolFailure('not_a_repository', 'the project root is not inside a git repository');
    }
    throw new ToolFailure('git_error', `git ${args[0] ?? ''} failed`, {
      stderr: run.stderr.trim(),
      exitCode: run.code ?? -1,
    });
  }

  async status(signal: AbortSignal): Promise<GitStatusOutput> {
    const raw = await this.#git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], signal);
    let branch: string | null = null;
    let head: string | null = null;
    let upstream: string | null = null;
    let ahead = 0;
    let behind = 0;
    const files: GitStatusFile[] = [];
    const records = raw.split('\0');
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i] ?? '';
      if (record.startsWith('# branch.oid ')) {
        const oid = record.slice(13);
        head = oid === '(initial)' ? null : oid;
      } else if (record.startsWith('# branch.head ')) {
        const name = record.slice(14);
        branch = name === '(detached)' ? null : name;
      } else if (record.startsWith('# branch.upstream ')) upstream = record.slice(18);
      else if (record.startsWith('# branch.ab ')) {
        const match = /\+(\d+) -(\d+)/.exec(record);
        ahead = Number(match?.[1] ?? 0);
        behind = Number(match?.[2] ?? 0);
      } else if (record.startsWith('1 ') || record.startsWith('2 ') || record.startsWith('u ')) {
        const parts = record.split(' ');
        const xy = parts[1] ?? '..';
        const fieldCount = record.startsWith('1 ') ? 8 : record.startsWith('2 ') ? 9 : 10;
        const path = parts.slice(fieldCount).join(' ');
        const conflicted = record.startsWith('u ');
        const entry: GitStatusFile = {
          path,
          index: conflicted ? 'conflicted' : (STATE[xy.charAt(0)] ?? 'modified'),
          worktree: conflicted ? 'conflicted' : (STATE[xy.charAt(1)] ?? 'modified'),
          ...(record.startsWith('2 ') ? { oldPath: records[i + 1] ?? '' } : {}),
        };
        if (record.startsWith('2 ')) i += 1;
        files.push(entry);
      } else if (record.startsWith('? '))
        files.push({ path: record.slice(2), index: 'untracked', worktree: 'untracked' });
    }
    return { branch, head, upstream, ahead, behind, files, clean: files.length === 0 };
  }

  async diff(input: GitDiffInput, contextLines: number, signal: AbortSignal): Promise<GitDiffOutput> {
    const args = ['diff', '--no-color', '--no-ext-diff', '-M', `-U${String(contextLines)}`];
    if (input.staged === true) args.push('--cached');
    else if (input.base !== undefined) args.push(input.base);
    args.push('--');
    if (input.path !== undefined && input.path !== '.') args.push(input.path);
    const raw = await this.#git(args, signal);
    const truncated = raw.length > this.#options.maxOutputBytes;
    const files: GitDiffFile[] = parseUnifiedDiff(truncated ? raw.slice(0, this.#options.maxOutputBytes) : raw).map(
      (file) => {
        const path = file.newPath ?? file.oldPath ?? '';
        const status =
          file.oldPath === null
            ? 'added'
            : file.newPath === null
              ? 'deleted'
              : file.oldPath !== file.newPath
                ? 'renamed'
                : 'modified';
        return {
          path,
          ...(status === 'renamed' && file.oldPath !== null ? { oldPath: file.oldPath } : {}),
          status,
          binary: file.binary,
          hunks: file.hunks,
        };
      },
    );
    if (input.staged !== true && input.base === undefined) {
      const untracked = await this.#git(
        [
          'ls-files',
          '--others',
          '--exclude-standard',
          '-z',
          '--',
          ...(input.path !== undefined && input.path !== '.' ? [input.path] : []),
        ],
        signal,
      );
      for (const path of untracked.split('\0').filter(Boolean)) {
        const decoded = decodeText(await this.#fs.readFile(path).catch(() => new Uint8Array()));
        files.push({
          path,
          status: 'added',
          binary: decoded.binary,
          hunks: decoded.binary ? [] : diffHunks('', decoded.text, contextLines),
        });
      }
    }
    return { files, truncated };
  }

  async commit(input: GitCommitInput, signal: AbortSignal): Promise<GitCommitOutput> {
    await this.#git(['add', '-A', '--', ...(input.paths ?? [])], signal);
    const hooks = this.#options.runHooks === true ? [] : ['--no-verify'];
    await this.#git(
      ['commit', ...hooks, '--file=-', ...(input.allowEmpty === true ? ['--allow-empty'] : [])],
      signal,
      input.message,
    );
    const [commit] = (await this.log({}, 1, signal)).commits;
    if (!commit) throw new ToolFailure('git_error', 'the commit is not in the log');
    const status = await this.status(signal);
    return { commit, branch: status.branch };
  }

  async branches(signal: AbortSignal): Promise<GitBranchListOutput> {
    const raw = await this.#git(
      ['for-each-ref', '--format=%(refname:short)%00%(objectname)%00%(HEAD)', 'refs/heads'],
      signal,
    );
    const branches = raw
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name = '', head = '', mark = ''] = line.split('\0');
        return { name, head, current: mark === '*' };
      });
    return { current: branches.find((branch) => branch.current)?.name ?? null, branches };
  }

  async createBranch(input: GitBranchCreateInput, signal: AbortSignal): Promise<GitBranchOutput> {
    await this.#git(['branch', '--no-track', input.name, ...(input.from === undefined ? [] : [input.from])], signal);
    if (input.switch === true) return this.switchBranch(input.name, signal);
    const head = (await this.#git(['rev-parse', '--verify', `refs/heads/${input.name}`], signal)).trim();
    return { name: input.name, head, current: false };
  }

  async switchBranch(name: string, signal: AbortSignal): Promise<GitBranchOutput> {
    await this.#git(['switch', '--no-guess', name], signal);
    const head = (await this.#git(['rev-parse', '--verify', 'HEAD'], signal)).trim();
    return { name, head, current: true };
  }

  async log(input: GitLogInput, limit: number, signal: AbortSignal): Promise<GitLogOutput> {
    const args = ['log', `-n${String(limit)}`, '--format=%H%x00%h%x00%an <%ae>%x00%aI%x00%s%x00%b%x1e'];
    if (input.ref !== undefined) args.push(input.ref);
    args.push('--');
    if (input.path !== undefined && input.path !== '.') args.push(input.path);
    let raw: string;
    try {
      raw = await this.#git(args, signal);
    } catch (error) {
      // A repository without commits has no log.
      if (
        error instanceof ToolFailure &&
        String(error.error.details?.['stderr'] ?? '').includes('does not have any commits')
      ) {
        return { commits: [] };
      }
      throw error;
    }
    const commits = raw
      .split('\x1e')
      .map((record) => record.replace(/^\n/, ''))
      .filter(Boolean)
      .map((record): GitCommit => {
        const [sha = '', shortSha = '', author = '', date = '', subject = '', body = ''] = record.split('\0');
        return { sha, shortSha, author, date, subject, body: body.trim() };
      });
    return { commits };
  }
}
