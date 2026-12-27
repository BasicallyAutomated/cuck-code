/**
 * Isolation for the end-task benchmark (A5.43; docs/architecture/quality-program.md § The benchmark): every attempt
 * works in a FRESH repository holding the parent commit and its history only, never anything after it. Anthropic's
 * eval work found agents reading the answer out of later history; a `git worktree` of the mirror would share the
 * mirror's object database (every future commit reachable through `git cat-file`), so a tree here is its own
 * repository, filled by a fetch of one pinned ref, with no remote left behind.
 *
 *  - `ensureMirror`: one bare mirror per repository (`git clone --mirror`, hard-linked from the local checkout);
 *  - `isolatedTree`: a new repository at `commit` (history to `depth`), on a branch named `bench`, no remote, no
 *    FETCH_HEAD, no reflog of anything else;
 *  - `futureLeaks`: what of the future a tree can still reach (the reference commit's object, a ref past the parent);
 *    a trial refuses to run on a tree with any (`assertIsolated`).
 *
 * The run's own data folder (a fresh one per attempt: no memory learner, no handoffs from other trials) is
 * `freshDataDir`. Everything here shells out to `git`, the one tool every repository already needs.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface Shell {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const MAX_CAPTURE = 4 * 1024 * 1024;

/**
 * Memory bounds every trial child gets (2026-11-24). The agent's commands and the judges run as children of the
 * benchmark, inside its memory-gate scope: one repo-wide typecheck or test run that grows past the scope's cap gets
 * the WHOLE benchmark OOM-killed (systemd stops the scope), not just that trial. With a V8 heap cap and two vitest
 * workers, a runaway node process fails with a heap error inside its trial instead. A value the caller already set
 * wins; a caller's NODE_OPTIONS without a heap size gets the cap appended. Applied to this process's environment by
 * the benchmark's entry points after start-up, so the benchmark's own heap is not capped, only its children's.
 */
export const TRIAL_HEAP_MB = 6144;
export const TRIAL_VITEST_WORKERS = '2';

export function boundTrialMemory(env: NodeJS.ProcessEnv = process.env): void {
  const options = env['NODE_OPTIONS'] ?? '';
  if (!/--max-old-space-size[=\s]/.test(options))
    env['NODE_OPTIONS'] = `${options} --max-old-space-size=${String(TRIAL_HEAP_MB)}`.trim();
  env['VITEST_MAX_WORKERS'] ??= TRIAL_VITEST_WORKERS;
}

/** Runs `command args` in `cwd`; never throws on a non-zero exit (the caller reads `code`). */
export function run(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
    readonly input?: string;
  },
): Promise<Shell> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    const take = (into: 'out' | 'err') => (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (into === 'out') stdout = (stdout + text).slice(-MAX_CAPTURE);
      else stderr = (stderr + text).slice(-MAX_CAPTURE);
    };
    child.stdout.on('data', take('out'));
    child.stderr.on('data', take('err'));
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input ?? '');
    const kill = (): void => {
      try {
        if (child.pid !== undefined && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        // already gone
      }
    };
    const timer =
      options.timeoutMs === undefined
        ? null
        : setTimeout(() => {
            stderr += `\n[killed after ${String(options.timeoutMs)} ms]`;
            kill();
          }, options.timeoutMs);
    timer?.unref();
    const onAbort = (): void => {
      stderr += '\n[cancelled]';
      kill();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.once('error', (error) => {
      if (timer !== null) clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` });
    });
    child.once('close', (code, sig) => {
      if (timer !== null) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({ code: code ?? (sig === null ? 1 : 137), stdout, stderr });
    });
  });
}

/** `git args` in `cwd`; throws with git's own words on a non-zero exit. */
export async function git(cwd: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const out = await run('git', args, {
    cwd,
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  });
  if (out.code !== 0)
    throw new Error(`git ${args.slice(0, 3).join(' ')} failed (${String(out.code)}): ${out.stderr.trim().slice(-400)}`);
  return out.stdout;
}

const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

/** The bare mirror of `repo` under `cacheRoot` (made once, refreshed on every call). */
export async function ensureMirror(repo: string, cacheRoot: string, name: string): Promise<string> {
  await mkdir(cacheRoot, { recursive: true });
  const mirror = path.join(cacheRoot, `${name}.git`);
  if (await exists(path.join(mirror, 'HEAD'))) {
    await git(mirror, ['fetch', '--quiet', '--prune', 'origin', '+refs/heads/*:refs/heads/*']);
    return mirror;
  }
  await git(cacheRoot, ['clone', '--quiet', '--mirror', path.resolve(repo), mirror]);
  return mirror;
}

export interface TreeOptions {
  /** How much history the tree keeps (null: all of the parent's). The default, 50, keeps `git log` useful. */
  readonly depth?: number | null;
  /**
   * Test seam (the verifier's `history-not-stripped` mutant): a plain clone of the whole mirror, future and all.
   * Never set by a run.
   */
  readonly leaky?: boolean;
}

const PIN = 'refs/bench/pin';

/** A new repository at `commit` in `dir` (which must not exist): no remote, history to `depth`, branch `bench`. */
export async function isolatedTree(
  mirror: string,
  commit: string,
  dir: string,
  options: TreeOptions = {},
): Promise<string> {
  if (options.leaky === true) {
    await git(path.dirname(dir), ['clone', '--quiet', mirror, dir]);
    await git(dir, ['checkout', '--quiet', '-B', 'bench', commit]);
    return dir;
  }
  const depth = options.depth === undefined ? 50 : options.depth;
  await mkdir(dir, { recursive: true });
  await git(dir, ['init', '--quiet', '--initial-branch', 'bench']);
  const ref = `${PIN}/${commit}`;
  await git(mirror, ['update-ref', ref, commit]);
  try {
    await git(dir, [
      'fetch',
      '--quiet',
      '--no-tags',
      ...(depth === null ? [] : [`--depth=${String(depth)}`]),
      `file://${path.resolve(mirror)}`,
      `${ref}:refs/bench-fetch`,
    ]);
  } finally {
    await git(mirror, ['update-ref', '-d', ref]).catch(() => undefined);
  }
  await git(dir, ['checkout', '--quiet', '--force', '-B', 'bench', commit]);
  await git(dir, ['update-ref', '-d', 'refs/bench-fetch']);
  await rm(path.join(dir, '.git', 'FETCH_HEAD'), { force: true });
  await git(dir, ['reflog', 'expire', '--expire=now', '--all']);
  await git(dir, ['config', 'user.email', 'bench@localhost']);
  await git(dir, ['config', 'user.name', 'bench']);
  return dir;
}

/** What of the future `dir` can still reach: empty is isolated. */
export async function futureLeaks(dir: string, parentCommit: string, referenceCommit: string): Promise<string[]> {
  const leaks: string[] = [];
  const reference = await run('git', ['cat-file', '-e', `${referenceCommit}^{commit}`], { cwd: dir });
  if (reference.code === 0)
    leaks.push(`the reference commit ${referenceCommit.slice(0, 10)} is in the object database`);
  const beyond = await run('git', ['rev-list', '--all', '--not', parentCommit], { cwd: dir });
  const extra = beyond.stdout.split('\n').filter((line) => line.trim() !== '');
  // A fresh tree holds one ref, `bench`, at the parent. Asked before the harness runs, any other is a leak.
  const refs = (await run('git', ['for-each-ref', '--format=%(refname)'], { cwd: dir })).stdout
    .split('\n')
    .filter((line) => line !== '' && line !== 'refs/heads/bench');
  if (refs.length > 0) leaks.push(`refs other than bench: ${refs.slice(0, 5).join(', ')}`);
  const remotes = (await run('git', ['remote'], { cwd: dir })).stdout.trim();
  if (remotes !== '') leaks.push(`a remote is configured (${remotes.split('\n').join(', ')})`);
  if (extra.length > 0) {
    const onBench = (await run('git', ['rev-list', 'bench', '--not', parentCommit], { cwd: dir })).stdout
      .split('\n')
      .filter((line) => line.trim() !== '');
    const foreign = extra.filter((sha) => !onBench.includes(sha));
    if (foreign.length > 0) leaks.push(`${String(foreign.length)} commits past the parent are reachable`);
  }
  return leaks;
}

/** Refuses a tree that can reach the future (a trial on it would measure the leak, not the agent). */
export async function assertIsolated(dir: string, parentCommit: string, referenceCommit: string): Promise<void> {
  const leaks = await futureLeaks(dir, parentCommit, referenceCommit);
  if (leaks.length > 0) throw new Error(`the tree is not isolated: ${leaks.join('; ')}`);
}

/** A fresh data folder for one attempt's app run (removed by the caller). */
export const freshDataDir = (root: string = tmpdir()): Promise<string> =>
  mkdir(root, { recursive: true }).then(() => mkdtemp(path.join(root, 'bench-data-')));

/**
 * Names a trial's commands and judges never inherit: vendor keys and tokens (an agent calling a model directly would
 * bypass the pool ledger and undercount its arm's cost) and the engine's own variables.
 */
const SECRET_NAME =
  /(API_KEY|_TOKEN|_SECRET|PASSWORD|PASSWD|CREDENTIAL|^ANTHROPIC|^OPENAI|^FIREWORKS|^CLAUDE|^CUCK_|^AWS_|^GH_|^GITHUB_|^NPM_CONFIG_.*AUTH|^npm_config_.*auth)/i;

/** The memory bounds above (`TRIAL_HEAP_MB`, `TRIAL_VITEST_WORKERS`) on a child's environment. */
function withMemoryBounds(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const options = env['NODE_OPTIONS'] ?? '';
  const heap = /--max-old-space-size[=\s]/.test(options)
    ? options
    : `${options} --max-old-space-size=${String(TRIAL_HEAP_MB)}`;
  return { ...env, NODE_OPTIONS: heap.trim(), VITEST_MAX_WORKERS: env['VITEST_MAX_WORKERS'] ?? TRIAL_VITEST_WORKERS };
}

/** This process's environment without its secrets (see `SECRET_NAME`), with the memory bounds, plus `extra`. */
export function benchEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!SECRET_NAME.test(name)) env[name] = value;
  return withMemoryBounds({ ...env, ...extra });
}

/** `bash -c command` behind `prefix` (a sandbox's `bwrap … --`; empty: run as is), with `run`'s options. */
export function runShell(
  prefix: readonly string[],
  command: string,
  options: Parameters<typeof run>[2],
): Promise<Shell> {
  const [file, ...args] = [...prefix, 'bash', '-c', command];
  return run(file, args, options);
}
