/**
 * Stored logs (ledger A3.27): a command whose output must outlive whoever started it. Its stdout and stderr go
 * straight to a FILE (the child's own descriptors, never a pipe to this process), it runs in its own session, and its
 * exit code is written beside the log when it ends. So when the owner dies — the host, its session, the whole
 * process — the command keeps running, nothing it writes is lost, and whoever re-attaches reads the result with
 * `readStoredLog` by its id.
 *
 * Compare the pipe a background process otherwise has (../host/background.ts over ./process.ts): its output lives in
 * the host's memory, and when the host dies the pipe breaks — the command is killed by SIGPIPE on its next write, and
 * what it wrote before is gone with the host. scripts/verify/resources.ts runs both against a killed owner.
 *
 * POSIX only (`/bin/sh`). On Windows the Rust host's Job Object is where this belongs (src-tauri/tool-host); this
 * answers `unsupported` there rather than pretend.
 */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { readFile, stat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolFailure } from '../protocol/errors.ts';
import { POSIX_SHELL } from './shell.ts';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
/** How much one read returns at most. */
export const STORED_READ_LIMIT = 256 * 1024;

export interface StoredSpawn {
  /** The command, run by bash (or `/bin/sh` without it) `-c` (./shell.ts). */
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** Where logs are kept (created when missing). */
  readonly dir: string;
  /** The log's id: letters, digits, `_` and `-`. */
  readonly id: string;
}

export interface StoredProcess {
  readonly id: string;
  readonly pid: number;
  readonly logPath: string;
  readonly exitPath: string;
}

export interface StoredRead {
  /** Where `text` starts in the log (bytes). */
  readonly offset: number;
  readonly text: string;
  /** Bytes in the log now. */
  readonly total: number;
  /** `exited` once the command wrote its exit code; `running` until then (or `unknown` when it never started). */
  readonly state: 'running' | 'exited' | 'unknown';
  readonly exitCode: number | null;
}

export const storedPaths = (dir: string, id: string): { readonly logPath: string; readonly exitPath: string } => {
  if (!ID.test(id)) throw new ToolFailure('invalid_input', 'a stored log id is letters, digits, _ and - only');
  return { logPath: join(dir, `${id}.log`), exitPath: join(dir, `${id}.exit`) };
};

/**
 * The shell that runs the command and records its exit: the command and the exit file come in the environment, so
 * nothing the command holds is ever spliced into this script, and it runs in a subshell, so its own `exit` ends only
 * itself and the exit code is still written. The exit file is written whole (a rename), so a reader
 * never sees half a number.
 */
const RUNNER =
  '( eval "$CC_STORED_COMMAND" ); code=$?; printf "%s" "$code" > "$CC_STORED_EXIT.tmp"; mv "$CC_STORED_EXIT.tmp" "$CC_STORED_EXIT"; exit "$code"';

export function spawnStored(spec: StoredSpawn): StoredProcess {
  if (process.platform === 'win32')
    throw new ToolFailure('unsupported', 'stored logs on Windows belong to the Rust host (its Job Object)');
  const { logPath, exitPath } = storedPaths(spec.dir, spec.id);
  mkdirSync(spec.dir, { recursive: true });
  const fd = openSync(logPath, 'a');
  try {
    // The same shell as a command run in the foreground: the RUNNER evals the person's command in it.
    const child = spawn(POSIX_SHELL, ['-c', RUNNER], {
      cwd: spec.cwd,
      env: { ...spec.env, CC_STORED_COMMAND: spec.command, CC_STORED_EXIT: exitPath },
      // Its own session and its own descriptors: neither this process's death nor its pipes reach it.
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    if (child.pid === undefined) throw new ToolFailure('internal', 'the command could not start');
    child.unref();
    return { id: spec.id, pid: child.pid, logPath, exitPath };
  } finally {
    closeSync(fd);
  }
}

/** Reads a stored log from `offset` (any process can, the one that started it or not). */
export async function readStoredLog(
  dir: string,
  id: string,
  offset = 0,
  limit = STORED_READ_LIMIT,
): Promise<StoredRead> {
  const { logPath, exitPath } = storedPaths(dir, id);
  // The exit file first: it is written after the command's last byte, so a log read after it is the whole log. Read
  // the other way round, a command that ends between the two reads answers `exited` with the output it had before.
  const exit = await readFile(exitPath, 'utf8').then(
    (text) => Number.parseInt(text, 10),
    () => null,
  );
  const total = await stat(logPath).then(
    (info) => info.size,
    () => -1,
  );
  if (total < 0) return { offset: 0, text: '', total: 0, state: 'unknown', exitCode: null };
  const start = Math.min(Math.max(0, offset), total);
  const length = Math.min(Math.max(0, limit), STORED_READ_LIMIT, total - start);
  const buffer = Buffer.alloc(length);
  const handle = await open(logPath, 'r');
  try {
    await handle.read(buffer, 0, length, start);
  } finally {
    await handle.close();
  }
  return {
    offset: start,
    text: buffer.toString('utf8'),
    total,
    state: exit === null ? 'running' : 'exited',
    exitCode: exit !== null && Number.isFinite(exit) ? exit : null,
  };
}

/** Stops a stored command and everything it started (its own session's group). */
export function killStored(pid: number, signal: NodeJS.Signals = 'SIGTERM'): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}
