/**
 * What a deploy does to the machine, behind one interface so the executor can be tested with a fake: read an
 * image's id, move a tag, bring a compose project up or stop it, run an operator's command. The real one shells out
 * to the `docker` CLI with an argv (never a shell) and caps every call's time and output.
 *
 * A call that changes the target can run under the target's LOCK (`{ lock: <file> }`): the real engine runs it as
 * `flock -w <seconds> <file> …`, so it waits while another holder (the watchdog's rollback) has the file, and the
 * command it runs is told the lock is already held (`CC_DEPLOY_LOCK_HELD=<file>`), so a script that takes the same
 * lock itself skips it instead of waiting on its own parent.
 */
import { execFile } from 'node:child_process';
import type { CommandSpec } from './types.ts';

export interface CommandResult {
  readonly code: number;
  /** stdout and stderr, the last 64 KiB. */
  readonly output: string;
}

export interface ComposeSpec {
  readonly project: string;
  readonly files: readonly string[];
  readonly cwd: string;
  readonly services: readonly string[];
}

/** Run under the target's lock file (flock), when there is one. */
export interface LockOption {
  readonly lock?: string | null;
}

/** The environment variable a command run under the target's lock finds the lock's path in. */
export const LOCK_HELD_ENV = 'CC_DEPLOY_LOCK_HELD';

export interface DeployEngine {
  /** The image id `ref` points at, or null when there is no such image. */
  imageId(ref: string): Promise<string | null>;
  tag(source: string, destination: string, options?: LockOption): Promise<void>;
  /** `docker compose up -d --no-build` (only the named services, when any). */
  composeUp(compose: ComposeSpec, options?: LockOption): Promise<void>;
  /**
   * `docker compose stop` (each service's own stop_grace_period, so a draining app gets its time). Absent on an
   * engine that cannot: a rollback that must stop the target first then fails and needs a person.
   */
  composeStop?(compose: ComposeSpec, options?: LockOption): Promise<void>;
  /** The image ids the project's running containers run (none running: empty). Absent: the engine cannot tell. */
  servedImages?(compose: ComposeSpec): Promise<string[]>;
  /** An operator's command with its `{placeholders}` filled; never through a shell unless the argv itself is one. */
  run(command: CommandSpec, vars: Readonly<Record<string, string>>, options?: LockOption): Promise<CommandResult>;
}

const OUTPUT_CAP = 64 * 1024;

export function fill(arg: string, vars: Readonly<Record<string, string>>): string {
  return arg.replace(/\{([A-Za-z]+)\}/g, (whole, key: string) => vars[key] ?? whole);
}

export function exec(
  file: string,
  args: readonly string[],
  options: {
    readonly timeoutMs: number;
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        timeout: options.timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        killSignal: 'SIGKILL',
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
      },
      (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`.slice(-OUTPUT_CAP);
        if (error === null) {
          resolve({ code: 0, output });
          return;
        }
        const code = typeof error.code === 'number' ? error.code : error.killed ? 124 : 1;
        resolve({ code, output: `${output}${error.killed ? '\n(timed out)' : ''}` });
      },
    );
  });
}

/**
 * `file args` as `flock -w <s> <lock> file args` when there is a lock (the wait is the call's own time, less a
 * margin so a timed-out wait reports as one), with the lock's path in the command's environment.
 */
export function underLock(
  file: string,
  args: readonly string[],
  lock: string | null | undefined,
  timeoutMs: number,
  flockBin = 'flock',
): { file: string; args: string[]; env?: Record<string, string> } {
  if (lock === null || lock === undefined) return { file, args: [...args] };
  const waitSeconds = Math.max(1, Math.floor((timeoutMs * 0.9) / 1000));
  return {
    file: flockBin,
    args: ['-w', String(waitSeconds), '-E', '75', lock, file, ...args],
    env: { [LOCK_HELD_ENV]: lock },
  };
}

/** Exit code of a command whose lock wait ran out (`flock -E 75`, EX_TEMPFAIL). */
export const LOCK_TIMED_OUT = 75;

export function dockerEngine(bin = 'docker', timeoutMs = 10 * 60_000, flockBin = 'flock'): DeployEngine {
  const docker = async (args: readonly string[], cwd?: string, lock?: string | null): Promise<string> => {
    const call = underLock(bin, args, lock, timeoutMs, flockBin);
    const result = await exec(call.file, call.args, {
      timeoutMs,
      ...(cwd === undefined ? {} : { cwd }),
      ...(call.env === undefined ? {} : { env: call.env }),
    });
    if (result.code !== 0)
      throw new Error(
        `${bin} ${args.slice(0, 3).join(' ')} failed (${String(result.code)}${result.code === LOCK_TIMED_OUT && lock ? `: the lock ${lock} stayed taken` : ''}): ${result.output.trim().slice(-800)}`,
      );
    return result.output;
  };
  const composeArgs = (compose: ComposeSpec): string[] => [
    'compose',
    '-p',
    compose.project,
    ...compose.files.flatMap((f) => ['-f', f]),
  ];
  return {
    async imageId(ref) {
      const result = await exec(bin, ['image', 'inspect', '--format', '{{.Id}}', ref], { timeoutMs: 60_000 });
      if (result.code !== 0) {
        if (/no such image|not found/i.test(result.output)) return null;
        throw new Error(`${bin} image inspect ${ref}: ${result.output.trim().slice(-400)}`);
      }
      return result.output.trim();
    },
    async tag(source, destination, options) {
      await docker(['tag', source, destination], undefined, options?.lock);
    },
    async composeUp(compose, options) {
      await docker(
        [...composeArgs(compose), 'up', '-d', '--no-build', '--remove-orphans', ...compose.services],
        compose.cwd,
        options?.lock,
      );
    },
    async servedImages(compose) {
      const ids = (
        await docker([...composeArgs(compose), 'ps', '-q', '--status', 'running', ...compose.services], compose.cwd)
      )
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
      if (ids.length === 0) return [];
      return (await docker(['inspect', '-f', '{{.Image}}', ...ids]))
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '');
    },
    async composeStop(compose, options) {
      await docker([...composeArgs(compose), 'stop', ...compose.services], compose.cwd, options?.lock);
    },
    async run(command, vars, options) {
      const argv = command.argv.map((a) => fill(a, vars));
      const [file, ...args] = argv;
      if (file === undefined) return { code: 2, output: 'empty argv' };
      const call = underLock(file, args, options?.lock, command.timeoutMs, flockBin);
      return exec(call.file, call.args, {
        timeoutMs: command.timeoutMs,
        ...(command.cwd === undefined ? {} : { cwd: fill(command.cwd, vars) }),
        ...(call.env === undefined ? {} : { env: call.env }),
      });
    },
  };
}
