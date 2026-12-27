/**
 * Checkpoints as hidden git refs (A2.20; docs/architecture/agent-runtime.md › One checkpoint store). Each checkpoint
 * is a commit of the WHOLE working tree (tracked and untracked, not ignored, plus every file the session touched even
 * when ignored), its parent the branch's HEAD, kept under `refs/cuck/checkpoints/<session>/<n>`:
 *
 *  - never on a branch, so it never shows in `git log` or `git log --all`'s branches (only `--all` would list refs,
 *    and the refs live outside `refs/heads`, `refs/tags` and `refs/remotes`; `git log --branches --tags` never sees one);
 *  - built through a separate index file (`GIT_INDEX_FILE`), so the person's staging area is untouched;
 *  - the manifest (label, time, which files, whether each existed, their etags) is the commit message's JSON body;
 *  - restore writes files back with `git restore --source=<commit> --worktree` (binary safe; the index untouched);
 *  - a test snapshot is the same commit, checked out in a worktree of its own (server/features/test-runs).
 *
 * Git runs locally or through a `GitSpawn` (the server runs it in the project's sandbox: a repository's config can
 * name programs, ./git.ts). Pathspecs are literal (`--literal-pathspecs`): a confined path never reads as magic.
 */
import { spawn } from 'node:child_process';
import type { HostCheckpoints } from '../host/types.ts';
import { ToolFailure } from '../protocol/errors.ts';
import type { Checkpoint, CheckpointFile } from '../protocol/tools.ts';
import type { GitRun, GitSpawn } from './git.ts';

/** The ref namespace. A session's checkpoints are `<prefix>/<session>/<n>`, n from 1. */
export const CHECKPOINT_REF_PREFIX = 'refs/cuck/checkpoints';

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const MESSAGE_TITLE = 'cuck checkpoint';
const OUTPUT_CAP = 64 * 1024 * 1024;

export interface GitCheckpointOptions {
  /** The repository's working tree root (where git runs, or the spawner's root). */
  readonly root: string;
  /** Whose checkpoints these are: one ref folder per session. Letters, digits, `-` and `_`. */
  readonly sessionId: string;
  /** The scrubbed environment git runs with (the author of a checkpoint commit is fixed below). */
  readonly env: Readonly<Record<string, string>>;
  readonly binary?: string;
  /** Run git through this (a sandbox) instead of a local process. */
  readonly spawn?: GitSpawn;
}

interface Manifest {
  readonly label: string;
  readonly createdAt: number;
  readonly files: readonly CheckpointFile[];
}

function isManifest(value: unknown): value is Manifest {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Readonly<Record<string, unknown>>;
  return (
    typeof record['label'] === 'string' &&
    typeof record['createdAt'] === 'number' &&
    Array.isArray(record['files']) &&
    record['files'].every(
      (file: unknown) =>
        typeof file === 'object' &&
        file !== null &&
        typeof (file as Record<string, unknown>)['path'] === 'string' &&
        typeof (file as Record<string, unknown>)['existed'] === 'boolean',
    )
  );
}

/** `<session>/<n>` → its parts, or null when it is not one of this store's ids. */
function parseId(checkpointId: string): { readonly session: string; readonly n: number } | null {
  const match = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})\/([1-9][0-9]{0,9})$/.exec(checkpointId);
  if (!match) return null;
  return { session: match[1] ?? '', n: Number(match[2]) };
}

export class GitCheckpoints implements HostCheckpoints {
  readonly #options: GitCheckpointOptions;
  /** One create at a time per store: the index file and the next number are per session. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: GitCheckpointOptions) {
    if (!SESSION_ID.test(options.sessionId)) {
      throw new ToolFailure('invalid_input', 'a checkpoint session id is letters, digits, - and _');
    }
    this.#options = options;
  }

  get sessionId(): string {
    return this.#options.sessionId;
  }

  #run(
    args: readonly string[],
    signal: AbortSignal,
    extra: { readonly env?: Readonly<Record<string, string>>; readonly stdin?: string } = {},
  ): Promise<GitRun> {
    // core.autocrlf off: a checkpoint keeps and restores a file's bytes as they were. Git for Windows ships
    // autocrlf=true in its system config, under which a file written with LF came back from a restore with CRLF.
    // (A repository's own .gitattributes `text`/`eol` rules still apply, as they do to its other git commands.)
    const argv = [
      '-c',
      'core.quotepath=off',
      '-c',
      'core.autocrlf=false',
      '--no-pager',
      '--literal-pathspecs',
      ...args,
    ];
    const env = {
      ...this.#options.env,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      // A checkpoint is the tool's, not a person's commit: a fixed identity, never the session's.
      GIT_AUTHOR_NAME: 'Agent checkpoint',
      GIT_AUTHOR_EMAIL: 'checkpoint@cuck.invalid',
      GIT_COMMITTER_NAME: 'Agent checkpoint',
      GIT_COMMITTER_EMAIL: 'checkpoint@cuck.invalid',
      ...extra.env,
    };
    if (this.#options.spawn !== undefined) {
      return this.#options.spawn(argv, {
        env,
        signal,
        maxOutputBytes: OUTPUT_CAP,
        ...(extra.stdin === undefined ? {} : { stdin: extra.stdin }),
      });
    }
    return new Promise((resolve, reject) => {
      const child = spawn(this.#options.binary ?? 'git', argv, {
        cwd: this.#options.root,
        env,
        signal,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out: Buffer[] = [];
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 4000) stderr += chunk.toString('utf8');
      });
      child.stdin.on('error', () => {
        // git did not read its input.
      });
      child.stdin.end(extra.stdin ?? '');
      child.once('error', (error) => {
        if ((error as { code?: unknown }).code === 'ENOENT') {
          reject(new ToolFailure('unsupported', 'git is not installed on this host'));
        } else reject(error);
      });
      child.once('close', (code) => {
        resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr, code });
      });
    });
  }

  async #git(
    args: readonly string[],
    signal: AbortSignal,
    extra: { readonly env?: Readonly<Record<string, string>>; readonly stdin?: string } = {},
  ): Promise<string> {
    const run = await this.#run(args, signal, extra);
    if (run.code === 0) return run.stdout;
    if (/not a git repository/i.test(run.stderr)) {
      throw new ToolFailure('not_a_repository', 'checkpoints need the project to be a git repository');
    }
    throw new ToolFailure('git_error', `git ${args[0] ?? ''} failed (checkpoint)`, {
      stderr: run.stderr.trim().slice(0, 2000),
      exitCode: run.code ?? -1,
    });
  }

  #ref(n: number): string {
    return `${CHECKPOINT_REF_PREFIX}/${this.#options.sessionId}/${String(n)}`;
  }

  /** The commit a checkpoint id names (for a test snapshot), or null. */
  async commitOf(checkpointId: string, signal: AbortSignal): Promise<string | null> {
    const id = parseId(checkpointId);
    if (id?.session !== this.#options.sessionId) return null;
    const run = await this.#run(['rev-parse', '--verify', '-q', `${this.#ref(id.n)}^{commit}`], signal);
    return run.code === 0 ? run.stdout.trim() : null;
  }

  async #entries(signal: AbortSignal): Promise<readonly { readonly n: number; readonly checkpoint: Checkpoint }[]> {
    const raw = await this.#git(
      ['for-each-ref', '--format=%(refname)%00%(contents)%1e', `${CHECKPOINT_REF_PREFIX}/${this.#options.sessionId}/`],
      signal,
    );
    const entries: { n: number; checkpoint: Checkpoint }[] = [];
    for (const record of raw.split('\x1e')) {
      const [refname, contents] = record.replace(/^\n/, '').split('\0');
      if (refname === undefined || contents === undefined) continue;
      const n = Number(refname.slice(refname.lastIndexOf('/') + 1));
      if (!Number.isInteger(n) || n < 1) continue;
      const body = contents.slice(contents.indexOf('\n') + 1).trim();
      let manifest: unknown;
      try {
        manifest = JSON.parse(body);
      } catch {
        continue;
      }
      if (!isManifest(manifest)) continue;
      entries.push({
        n,
        checkpoint: {
          checkpointId: `${this.#options.sessionId}/${String(n)}`,
          label: manifest.label,
          createdAt: manifest.createdAt,
          files: manifest.files,
        },
      });
    }
    return entries.sort((a, b) => a.n - b.n);
  }

  async list(signal: AbortSignal): Promise<readonly Checkpoint[]> {
    return (await this.#entries(signal)).map((entry) => entry.checkpoint);
  }

  async get(checkpointId: string, signal: AbortSignal): Promise<Checkpoint | null> {
    const id = parseId(checkpointId);
    if (id?.session !== this.#options.sessionId) return null;
    return (await this.#entries(signal)).find((entry) => entry.n === id.n)?.checkpoint ?? null;
  }

  create(manifest: Manifest, signal: AbortSignal): Promise<Checkpoint> {
    const run = this.#queue.then(() => this.#create(manifest, signal));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #create(manifest: Manifest, signal: AbortSignal): Promise<Checkpoint> {
    const index = (
      await this.#git(
        ['rev-parse', '--path-format=absolute', '--git-path', `cuck-checkpoint-${this.#options.sessionId}.index`],
        signal,
      )
    ).trim();
    const env = { GIT_INDEX_FILE: index };
    const head = await this.#run(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], signal);
    const parent = head.code === 0 ? head.stdout.trim() : null;
    // `-m` (a single-tree merge, git-read-tree(1)) keeps the stat data of entries whose content matches the parent,
    // so `add -A` hashes only the files that changed since the last checkpoint. A plain read-tree zeroed it, and every
    // tracked file was read and hashed again on each turn (5.3 s over NFS for 8,814 files; 0.3 s with -m).
    await this.#git(parent === null ? ['read-tree', '--empty'] : ['read-tree', '-m', parent], signal, { env });
    await this.#git(['add', '-A', '--', '.'], signal, { env });
    // A file the session touched is kept even when the project ignores it (rewind must bring it back).
    const touched = manifest.files.filter((file) => file.existed).map((file) => file.path);
    if (touched.length > 0) await this.#git(['add', '-f', '--', ...touched], signal, { env });
    const tree = (await this.#git(['write-tree'], signal, { env })).trim();
    const message = `${MESSAGE_TITLE}${manifest.label === '' ? '' : `: ${manifest.label.split('\n')[0] ?? ''}`}\n\n${JSON.stringify(manifest)}\n`;
    const commit = (
      await this.#git(['commit-tree', tree, ...(parent === null ? [] : ['-p', parent]), '-F', '-'], signal, {
        stdin: message,
      })
    ).trim();
    let n = ((await this.#entries(signal)).at(-1)?.n ?? 0) + 1;
    // The empty old value makes update-ref refuse a ref that exists: another writer took `n`, so take the next.
    for (let attempt = 0; attempt < 20; attempt += 1, n += 1) {
      const update = await this.#run(['update-ref', this.#ref(n), commit, ''], signal);
      if (update.code === 0) {
        return {
          checkpointId: `${this.#options.sessionId}/${String(n)}`,
          label: manifest.label,
          createdAt: manifest.createdAt,
          files: manifest.files,
        };
      }
    }
    throw new ToolFailure('git_error', 'could not store the checkpoint ref');
  }

  async restore(checkpointId: string, paths: readonly string[], signal: AbortSignal): Promise<void> {
    const commit = await this.commitOf(checkpointId, signal);
    if (commit === null) throw new ToolFailure('not_found', 'no such checkpoint');
    if (paths.length === 0) return;
    await this.#git(['restore', `--source=${commit}`, '--worktree', '--', ...paths], signal);
  }
}
