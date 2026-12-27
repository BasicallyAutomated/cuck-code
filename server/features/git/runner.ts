/**
 * How the git service runs git (A2.20). Every call names its working directory: the repository's own tree, a lane's
 * worktree or a test snapshot's. Two runners:
 *
 *   localGitRunner     local mode (the person's own machine, the CLI and the desktop app) and the tests
 *   sandboxGitRunner   the old hosted build: git through the project's sandbox (`Execution.gitSpawn`), because a repository's
 *                      config and hooks are code from the repository and never run on the hub (A1.13's rule). The
 *                      hub path is mapped into the sandbox's (`/work/...`) and passed as `git -C`.
 *
 * Both run with an argument array (never a shell), no pager, no prompts, optional locks off, and literal pathspecs.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { GitSpawn } from '../../../packages/tool-host/src/node/git.ts';
import { neutralGitEnv } from '../../../packages/tool-host/src/node/git-safety.ts';

export interface GitRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
}

export interface GitRunOptions {
  /** Variables for this call on top of the runner's own (an index file, an identity). */
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly signal?: AbortSignal;
}

export interface GitRunner {
  /** Runs `git <args>` in `cwd`, an absolute path on the hub. Never rejects for a non-zero exit. */
  run(cwd: string, args: readonly string[], options?: GitRunOptions): Promise<GitRunResult>;
}

const BASE_ARGS = ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '--no-pager', '--literal-pathspecs'];
const BASE_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
const OUTPUT_CAP = 64 * 1024 * 1024;
const STDERR_CAP = 8_000;

/** git on this machine. `env` is the scrubbed environment (never the hub's secrets). */
export function localGitRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly binary?: string;
  /**
   * Accounts phase 5: a repository someone who is not an admin may change: every call runs with nothing of the
   * repository's executed (../../../packages/tool-host/src/node/git-safety.ts › neutralGitEnv, read in its `cwd`).
   */
  readonly neutral?: boolean;
}): GitRunner {
  return {
    async run(cwd, args, call = {}) {
      const base = { ...options.env, ...BASE_ENV, ...call.env };
      const neutral =
        options.neutral === true ? await neutralGitEnv(options.binary ?? 'git', cwd, base, call.signal) : {};
      return new Promise((resolve, reject) => {
        const child = spawn(options.binary ?? 'git', [...BASE_ARGS, ...args], {
          cwd,
          env: { ...base, ...neutral },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          ...(call.signal === undefined ? {} : { signal: call.signal }),
        });
        const out: Buffer[] = [];
        let bytes = 0;
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes <= OUTPUT_CAP) out.push(chunk);
        });
        child.stderr.on('data', (chunk: Buffer) => {
          if (stderr.length < STDERR_CAP) stderr += chunk.toString('utf8');
        });
        child.stdin.on('error', () => {
          // git did not read its input.
        });
        child.stdin.end(call.stdin ?? '');
        child.once('error', reject);
        child.once('close', (code) => {
          resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: stderr.slice(0, STDERR_CAP), code });
        });
      });
    },
  };
}

/**
 * git in the project's sandbox. `roots.hub` is the project's folder on the hub and `roots.sandbox` where the sandbox
 * mounts it (`/work`); a `cwd` outside the hub root is refused (a lane's worktree lives under the project's folder).
 * A hub path in the arguments (a lane's or a snapshot's tree for `worktree add` / `remove`) is the same folder as the
 * sandbox mounts it, and `worktree list` answers with hub paths again: git in the sandbox never sees a hub path, so a
 * tree is made where the hub reads it, never in the container's own filesystem.
 */
export function sandboxGitRunner(
  gitSpawn: GitSpawn,
  roots: { readonly hub: string; readonly sandbox: string },
  env: Readonly<Record<string, string>>,
): GitRunner {
  return {
    async run(cwd, args, call = {}) {
      const relative = path.relative(roots.hub, cwd);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`git service: ${cwd} is outside the project's folder`);
      }
      const toSandbox = (hub: string): string | null => {
        const rel = path.relative(roots.hub, hub);
        if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
        return rel === '' ? roots.sandbox : path.posix.join(roots.sandbox, ...rel.split(path.sep));
      };
      const inSandbox = toSandbox(cwd) ?? roots.sandbox;
      const mapped = args.map((arg) => (path.isAbsolute(arg) ? (toSandbox(arg) ?? arg) : arg));
      const run = await gitSpawn(['-C', inSandbox, ...BASE_ARGS, ...mapped], {
        env: { ...env, ...BASE_ENV, ...call.env },
        signal: call.signal ?? new AbortController().signal,
        maxOutputBytes: OUTPUT_CAP,
        ...(call.stdin === undefined ? {} : { stdin: call.stdin }),
      });
      if (!(args.includes('worktree') && args.includes('list'))) return run;
      const prefix = roots.sandbox.endsWith('/') ? roots.sandbox : `${roots.sandbox}/`;
      const toHub = (line: string): string => {
        const match = /^worktree (.*)$/.exec(line);
        const tree = match?.[1];
        if (tree === undefined) return line;
        if (tree === roots.sandbox) return `worktree ${roots.hub}`;
        return tree.startsWith(prefix)
          ? `worktree ${path.join(roots.hub, ...tree.slice(prefix.length).split('/'))}`
          : line;
      };
      return { ...run, stdout: run.stdout.split('\n').map(toHub).join('\n') };
    },
  };
}

/**
 * The environment a one-off `git` probe of the app's own (a session's start facts, its scratch files) runs with in
 * `dir`: this process's, and for a repository someone who is not an admin may change (`neutral`, accounts phase 5)
 * with nothing of the repository's executed on top (`neutralGitEnv`); null when that cannot be made safely (the probe
 * then answers nothing).
 */
export async function probeGitEnv(dir: string, neutral: boolean): Promise<NodeJS.ProcessEnv | null> {
  if (!neutral) return process.env;
  const own: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) own[name] = value;
  const extra = await neutralGitEnv('git', dir, own).catch(() => null);
  return extra === null ? null : { ...own, ...extra };
}
