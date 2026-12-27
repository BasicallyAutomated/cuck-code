/**
 * A terminal that runs ONE program (never a shell) on this machine: Claude Code's own sign-in
 * (../accounts/claude-terminal.ts) and a session opened in its harness's terminal (../sessions/terminal/). The person's
 * keystrokes go to the program and its output to the page's terminal through the code module's live work (./live.ts);
 * when the program ends, the terminal ends.
 *
 * A real TTY through script(1) where the machine has it (util-linux on Linux, the serve image; the BSD one on macOS),
 * else plain pipes. On Linux the TTY is resizable from outside: script(1)'s shell writes its TTY's device name to a
 * private file, and `stty -F` sets a new size there (a pipe carries no window size, but the kernel tells the program
 * of a new one, SIGWINCH, whoever sets it).
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findScript } from '../../../packages/tool-host/src/node/pty.ts';
import type { OpenedTerminal, TerminalSink } from './execution.ts';

const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** How the program starts: through script(1) for a TTY where there is one, else directly over pipes. */
export interface CommandLaunch {
  readonly file: string;
  readonly args: readonly string[];
  readonly tty: boolean;
  readonly resizable: boolean;
}

/**
 * How `binary args` starts: through script(1) for a TTY where there is one, else directly over pipes. `ttyFile`: where
 * script(1)'s shell writes the TTY's device name (`tty`), so the TTY can be resized from outside (`stty -F`).
 */
export function launchOf(
  binary: string,
  args: readonly string[],
  size: { readonly cols: number; readonly rows: number },
  env: Readonly<Record<string, string | undefined>> = process.env,
  ttyFile: string | null = null,
): CommandLaunch {
  const line = [binary, ...args].map(quoted).join(' ');
  const script = findScript(env);
  if (script !== null)
    return {
      file: script,
      args: [
        '-q',
        '-f',
        '-e',
        '-c',
        `${ttyFile === null ? '' : `tty > ${quoted(ttyFile)} 2>/dev/null; `}stty cols ${String(size.cols)} rows ${String(size.rows)} 2>/dev/null; exec ${line}`,
        '/dev/null',
      ],
      tty: true,
      resizable: ttyFile !== null,
    };
  if (process.platform === 'darwin')
    return { file: '/usr/bin/script', args: ['-q', '/dev/null', binary, ...args], tty: true, resizable: false };
  return { file: binary, args, tty: false, resizable: false };
}

/** A private file for script(1)'s shell to name its TTY in (Linux only: elsewhere the size stays the one at start). */
export function ttyFileFor(prefix: string): string | null {
  return process.platform === 'linux' ? path.join(mkdtempSync(path.join(tmpdir(), prefix)), 'tty') : null;
}

/** Removes a TTY file's private folder (`ttyFileFor`); nothing when there is none. */
export function removeTtyFile(ttyFile: string | null): void {
  if (ttyFile !== null) rmSync(path.dirname(ttyFile), { recursive: true, force: true });
}

/** The TTY's device name script(1)'s shell wrote (`/dev/pts/N`), or null when it has not (yet). */
function ttyOf(file: string): string | null {
  try {
    const name = readFileSync(file, 'utf8').trim();
    return /^\/dev\/[A-Za-z0-9/._-]+$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** Sets the TTY's size from outside; the kernel sends the program SIGWINCH, and it draws again at the new size. */
function sttySize(device: string, cols: number, rows: number): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      'stty',
      ['-F', device, 'cols', String(cols), 'rows', String(rows)],
      { timeout: 2_000, windowsHide: true },
      () => {
        resolve(); // A refused resize leaves the size as it was: the terminal still works, only drawn wider.
      },
    );
  });
}

/** How long the page's terminal must keep one size before the TTY takes it. */
const RESIZE_SETTLE_MS = 300;

/** What a caller sees of the running program besides the terminal itself. */
export interface CommandObserver {
  /** Each piece of output, as the program wrote it. */
  readonly output?: (text: string) => void;
  /** The program ended (before the terminal's own end). */
  readonly exit?: (code: number | null) => void;
  /** The TTY is about to take a new size. */
  readonly resized?: (cols: number, rows: number) => void;
  /** How to type into the program (given once it started). */
  readonly writer?: (write: (data: string) => void) => void;
}

/**
 * Starts the program as `launch` says, in `cwd` with exactly `env`. `name`: what the terminal's tab calls it. The TTY
 * file (`ttyFile`, resizable launches only) is removed when the program ends.
 */
export function startCommandTerminal(
  name: string,
  launch: CommandLaunch,
  cwd: string,
  env: Readonly<Record<string, string>>,
  sink: TerminalSink,
  observer: CommandObserver = {},
  ttyFile: string | null = null,
): OpenedTerminal {
  const windows = process.platform === 'win32';
  const child: ChildProcess = spawn(launch.file, [...launch.args], {
    cwd,
    env,
    detached: !windows,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const decoder = new TextDecoder();
  const forward = (chunk: Buffer): void => {
    const text = decoder.decode(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), { stream: true });
    observer.output?.(text);
    sink.data(launch.tty ? text : text.replace(/\r?\n/g, '\r\n'));
  };
  child.stdout?.on('data', forward);
  child.stderr?.on('data', forward);
  child.stdin?.on('error', () => undefined); // the program is gone: its exit says so
  let exitCode: number | null = null;
  const exited = new Promise<number | null>((resolve) => {
    child.once('error', () => {
      removeTtyFile(ttyFile);
      observer.exit?.(null);
      sink.exit(null);
      resolve(null);
    });
    child.once('close', (code) => {
      removeTtyFile(ttyFile);
      exitCode = code;
      observer.exit?.(code);
      sink.exit(code);
      resolve(code);
    });
  });
  const signal = (signalName: NodeJS.Signals): void => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (child.pid !== undefined && !windows) process.kill(-child.pid, signalName);
      else child.kill(signalName);
    } catch {
      // Already gone.
    }
  };
  const write = (data: string): void => {
    child.stdin?.write(launch.tty ? data : data.replace(/\r(?!\n)/g, '\n'));
  };
  observer.writer?.(write);
  let settled: { readonly cols: number; readonly rows: number } | null = null;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    shell: name,
    input: (data) => {
      write(data);
      return Promise.resolve();
    },
    // The page's terminal sets its own size: through `stty -F` on script(1)'s TTY, since a pipe carries no window size.
    // Elsewhere (no TTY, macOS's script) the size stays the one set at the start. A terminal that is opening resizes
    // many times (each frame of its animation): only the size it settles on is applied, since each new size makes the
    // program draw again.
    resize: (cols, rows) => {
      settled = { cols, rows };
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const size = settled;
        const device = launch.resizable && ttyFile !== null ? ttyOf(ttyFile) : null;
        if (size === null || device === null || child.exitCode !== null) return;
        // The observer first: the program may draw at the new size before stty itself has returned.
        observer.resized?.(size.cols, size.rows);
        void sttySize(device, size.cols, size.rows);
      }, RESIZE_SETTLE_MS);
      resizeTimer.unref();
      return Promise.resolve();
    },
    async close() {
      signal('SIGHUP');
      setTimeout(() => {
        signal('SIGKILL');
      }, 1_000).unref();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2_000))]);
      return exitCode;
    },
  };
}
