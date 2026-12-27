/**
 * The checks after every change to a shared file (A4g.9; DESIGN § Tests that never block the agent): the project's
 * typecheck and the tests the change affects, run on a SNAPSHOT of the project with every shared copy written over
 * it, never on the live tree (a shared copy reaches the disk only when an agent writes it). The affected tests come
 * from the import graph (../test-runs/selection.ts): a change the graph cannot place runs every test.
 *
 * `snapshotChecks` keeps one snapshot folder per project: a copy of the project's files (not `.git`, not
 * `node_modules`, which is linked, nor the project data folder), refreshed before each run from files whose size or
 * time changed, with the overlay written last. Commands run without a shell, with a timeout and capped output. On a
 * server the same port runs in the project's sandbox; this one runs on the hub's own machine (local mode, the proof).
 */
import { spawn } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { HostProcesses } from '../../../packages/tool-host/src/host/types.ts';
import { affectedTests, importGraph } from '../test-runs/selection.ts';

export type CheckStatus = 'passed' | 'failed' | 'error' | 'none';

export interface CheckOutcome {
  readonly status: CheckStatus;
  /** The command's last output (capped). */
  readonly output: string;
  readonly durationMs: number;
}

export interface CoEditCheckResult {
  readonly path: string;
  /** The shared copy's revision the checks ran on. */
  readonly revision: number;
  /** Every revision this result answers (edits that arrived while the previous run was going). */
  readonly covers: readonly number[];
  readonly typecheck: CheckOutcome;
  /** `files`: the affected test files run; null: every test (the change could not be placed). */
  readonly tests: CheckOutcome & { readonly files: readonly string[] | null };
}

export interface CheckRequest {
  readonly path: string;
  readonly revision: number;
  /** Every shared copy of the project, path → text. */
  readonly overlay: ReadonlyMap<string, string>;
}

export interface CoEditCheckPort {
  run(request: CheckRequest): Promise<Omit<CoEditCheckResult, 'covers'>>;
  /** Stops the runs in flight (their commands are killed), waits for them, then removes the snapshot; no run after. */
  dispose(): Promise<void>;
}

export interface SnapshotChecksOptions {
  /** The project's folder. */
  readonly root: string;
  readonly dataFolder: string;
  /** argv, run in the snapshot. */
  readonly typecheck: readonly string[];
  /** argv; the affected test files are appended (none: no files → the whole command). */
  readonly test: readonly string[];
  readonly timeoutMs?: number;
  /** Where the snapshot folder is made (default: the system's temp folder); a sandbox needs it inside `root`. */
  readonly scratchDir?: string;
  /** How a command runs (default: a child process on this machine; `hostRunner` runs it through a sandbox). */
  readonly run?: CommandRunner;
}

/** Runs `argv` in `cwd` (absolute, inside the snapshot) and answers its outcome; never rejects. `signal` kills it. */
export type CommandRunner = (
  argv: readonly string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<CheckOutcome>;

/**
 * A runner over a tool host's process backend (a project's sandbox on a server: ../code/execution.ts): the command
 * line is quoted by the host, and `cwd` is passed relative to `root`, which the host sees as its own root.
 */
export function hostRunner(
  processes: HostProcesses,
  root: string,
  env: Readonly<Record<string, string>>,
): CommandRunner {
  return async (argv, cwd, timeoutMs, signal) => {
    const started = Date.now();
    let output = '';
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    const stop = (): void => {
      controller.abort();
    };
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted === true) stop();
    try {
      const exit = await processes.run({
        command: argv.map((arg) => processes.quote(arg)).join(' '),
        cwd: path.relative(root, cwd) || '.',
        env,
        signal: controller.signal,
        onOutput: (_stream, chunk) => {
          output = `${output}${typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')}`.slice(
            -OUTPUT_CAP,
          );
        },
      });
      const status: CheckStatus = exit.signal !== null ? 'error' : exit.exitCode === 0 ? 'passed' : 'failed';
      return { status, output, durationMs: Date.now() - started };
    } catch (error) {
      return {
        status: 'error',
        output: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - started,
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  };
}

const OUTPUT_CAP = 8_000;
const SKIP = new Set(['.git', 'node_modules']);

/** A child process on this machine, without a shell (the default). */
const WINDOWS = process.platform === 'win32';

export const localRunner: CommandRunner = (argv, cwd, timeoutMs, signal) => {
  const started = Date.now();
  const [command, ...args] = argv;
  if (command === undefined) return Promise.resolve({ status: 'error', output: 'no command', durationMs: 0 });
  return new Promise((resolve) => {
    let output = '';
    // Its own process group on POSIX, so a stop takes the whole tree: a check is a tree (`pnpm typecheck` runs tsc,
    // `sh -c` forks), and killing only the top left the rest running and holding the output open.
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: '1' },
      detached: !WINDOWS,
      windowsHide: true,
    });
    const keep = (chunk: Buffer): void => {
      output = `${output}${chunk.toString('utf8')}`.slice(-OUTPUT_CAP);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const kill = (): void => {
      const pid = child.pid;
      if (pid === undefined) return;
      if (WINDOWS) {
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        return;
      }
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL'); // The group is gone; the command itself may not be.
      }
    };
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    if (signal?.aborted === true) kill();
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      resolve({ status: 'error', output: error.message, durationMs: Date.now() - started });
    });
    child.on('close', (code, killedBy) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      const status: CheckStatus = killedBy !== null ? 'error' : code === 0 ? 'passed' : 'failed';
      resolve({
        status,
        output: killedBy !== null ? `${output}\n(killed: ${killedBy})` : output,
        durationMs: Date.now() - started,
      });
    });
  });
};

export function snapshotChecks(options: SnapshotChecksOptions): CoEditCheckPort {
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  const runner = options.run ?? localRunner;
  // Disposal kills what is running and waits for it: a command still writing in the snapshot (a test's cache, a
  // build file) while it is removed made the removal fail (ENOTEMPTY), and left files behind after the app closed.
  const stopped = new AbortController();
  const inFlight = new Set<Promise<unknown>>();
  const run = (argv: readonly string[], cwd: string, ms: number): Promise<CheckOutcome> =>
    runner(argv, cwd, ms, stopped.signal);
  const seen = new Map<string, string>();
  const overlaid = new Set<string>();
  let dir: Promise<string> | null = null;

  const sync = async (snapshot: string, rel = ''): Promise<void> => {
    for (const entry of await readdir(path.join(options.root, rel), { withFileTypes: true })) {
      if (SKIP.has(entry.name) || (rel === '' && entry.name === options.dataFolder)) continue;
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        await mkdir(path.join(snapshot, child), { recursive: true });
        await sync(snapshot, child);
      } else if (entry.isFile()) {
        const stat = await lstat(path.join(options.root, child));
        const stamp = `${String(stat.size)}:${String(stat.mtimeMs)}`;
        if (seen.get(child) === stamp && !overlaid.has(child)) continue;
        await copyFile(path.join(options.root, child), path.join(snapshot, child));
        seen.set(child, stamp);
        overlaid.delete(child);
      }
    }
  };

  const snapshotDir = (): Promise<string> => {
    dir ??= (async () => {
      const scratch = options.scratchDir ?? tmpdir();
      await mkdir(scratch, { recursive: true });
      const made = await mkdtemp(path.join(scratch, 'co-edit-'));
      try {
        // Relative, so it also resolves where a sandbox mounts the project somewhere else.
        await symlink(
          path.relative(made, path.join(options.root, 'node_modules')),
          path.join(made, 'node_modules'),
          'dir',
        );
      } catch {
        // No node_modules in the project: the commands find what they need on PATH.
      }
      return made;
    })();
    return dir;
  };

  const runOnce = async (request: CheckRequest): Promise<Omit<CoEditCheckResult, 'covers'>> => {
    const snapshot = await snapshotDir();
    await sync(snapshot);
    for (const [file, text] of request.overlay) {
      await mkdir(path.dirname(path.join(snapshot, file)), { recursive: true });
      await writeFile(path.join(snapshot, file), text);
      overlaid.add(file);
    }
    const typecheck = await run(options.typecheck, snapshot, timeoutMs);
    const files = affectedTests(await importGraph(snapshot, options.dataFolder), [request.path]);
    const tests =
      files !== null && files.length === 0
        ? { status: 'none' as const, output: 'no test reaches this file', durationMs: 0, files }
        : { ...(await run([...options.test, ...(files ?? [])], snapshot, timeoutMs)), files };
    return { path: request.path, revision: request.revision, typecheck, tests };
  };

  return {
    run(request) {
      if (stopped.signal.aborted) return Promise.reject(new Error('the checks of this project were stopped'));
      const running = runOnce(request);
      inFlight.add(running);
      void running.finally(() => inFlight.delete(running)).catch(() => undefined);
      return running;
    },
    async dispose() {
      stopped.abort();
      await Promise.allSettled([...inFlight]);
      if (dir !== null) await rm(await dir, { recursive: true, force: true });
      dir = null;
    },
  };
}
