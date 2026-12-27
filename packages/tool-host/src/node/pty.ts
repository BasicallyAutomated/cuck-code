/**
 * Terminals on Node. A real PTY needs a native module (node-pty), which this template does not install: its build
 * script would need an `allowBuilds` exception and a compiler on every machine. Two adapters instead:
 *
 *  - `fromNodePtyModule(nodePty)`: wraps any node-pty-compatible module the app installs itself (node-pty, or a
 *    prebuilt fork) — the real thing: colours, line editing, full-screen programs, resize.
 *  - `createScriptPtyAdapter()`: a real TTY through util-linux's script(1) over pipes (Linux; `defaultPtyAdapter`
 *    picks it when script is on PATH). Everything a terminal does but resize: the size is fixed at spawn.
 *  - `createPipePtyAdapter()`: the fallback, an interactive shell over pipes. Line-oriented programs work; there is
 *    no TTY (no job control, `resize` does nothing, full-screen programs and password prompts do not).
 */
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import type { PtyAdapter, PtyProcess, PtySpawnSpec } from '../host/types.ts';
import type { NodeFs } from './fs.ts';

/** The slice of node-pty's API the adapter uses. */
export interface NodePtyLike {
  spawn(
    file: string,
    args: readonly string[],
    options: {
      readonly name: string;
      readonly cols: number;
      readonly rows: number;
      readonly cwd: string;
      readonly env: Readonly<Record<string, string>>;
    },
  ): {
    onData(listener: (data: string) => void): unknown;
    onExit(listener: (event: { readonly exitCode: number }) => void): unknown;
    write(data: string): void;
    resize(cols: number, rows: number): void;
    kill(): void;
  };
}

function defaultShell(env: Readonly<Record<string, string>>): string {
  if (process.platform === 'win32') return env['ComSpec'] ?? env['COMSPEC'] ?? 'cmd.exe';
  return env['SHELL'] ?? '/bin/sh';
}

/** Absolute cwd for a spawn (the dispatcher already checked the relative one). */
type CwdResolver = (rel: string) => Promise<string>;

/**
 * Adapters spawn synchronously, but the cwd resolves asynchronously: the process starts once it is known, and
 * writes made before are queued.
 */
function deferred(start: () => Promise<PtyProcess>, shell: string): PtyProcess {
  const data: ((data: string) => void)[] = [];
  const exits: ((code: number | null) => void)[] = [];
  const queued: string[] = [];
  let ready: PtyProcess | null = null;
  let killed = false;
  void start().then(
    (pty) => {
      ready = pty;
      pty.onData((chunk) => {
        for (const listener of data) listener(chunk);
      });
      pty.onExit((code) => {
        for (const listener of exits) listener(code);
      });
      for (const chunk of queued.splice(0)) pty.write(chunk);
      if (killed) pty.kill();
    },
    () => {
      for (const listener of exits) listener(null);
    },
  );
  return {
    shell,
    onData: (listener) => data.push(listener),
    onExit: (listener) => exits.push(listener),
    write: (chunk) => {
      if (ready) ready.write(chunk);
      else queued.push(chunk);
    },
    resize: (cols, rows) => {
      ready?.resize(cols, rows);
    },
    kill: () => {
      killed = true;
      ready?.kill();
    },
  };
}

export function fromNodePtyModule(nodePty: NodePtyLike, fs: NodeFs): PtyAdapter {
  const cwdOf: CwdResolver = (rel) => fs.directory(rel);
  return {
    spawn(spec: PtySpawnSpec): PtyProcess {
      const shell = spec.shell ?? defaultShell(spec.env);
      return deferred(async () => {
        const pty = nodePty.spawn(shell, [], {
          name: 'xterm-256color',
          cols: spec.cols,
          rows: spec.rows,
          cwd: await cwdOf(spec.cwd),
          env: spec.env,
        });
        return {
          shell,
          onData: (listener) => {
            pty.onData(listener);
          },
          onExit: (listener) => {
            pty.onExit((event) => {
              listener(event.exitCode);
            });
          },
          write: (data) => {
            pty.write(data);
          },
          resize: (cols, rows) => {
            pty.resize(cols, rows);
          },
          kill: () => {
            pty.kill();
          },
        };
      }, shell);
    },
  };
}

/** How a shell is started over pipes: the plain one (no TTY), or through script(1), which gives it one. */
interface PipedHow {
  readonly command: (shell: string, spec: PtySpawnSpec) => { readonly file: string; readonly args: readonly string[] };
  readonly env: (spec: PtySpawnSpec) => Readonly<Record<string, string>>;
  /** True: the far side is a terminal (CR is Enter, output already has CRLF); false: a shell reading lines. */
  readonly tty: boolean;
}

function pipedAdapter(fs: NodeFs, how: PipedHow): PtyAdapter {
  return {
    spawn(spec: PtySpawnSpec): PtyProcess {
      const shell = spec.shell ?? defaultShell(spec.env);
      return deferred(async () => {
        const windows = process.platform === 'win32';
        const { file, args } = how.command(shell, spec);
        const child = spawn(file, args, {
          cwd: await fs.directory(spec.cwd),
          env: { ...spec.env, ...how.env(spec) },
          detached: !windows,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
        const decoder = new TextDecoder();
        const listeners: ((data: string) => void)[] = [];
        const forward = (chunk: Buffer) => {
          const text = decoder.decode(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), {
            stream: true,
          });
          for (const listener of listeners) listener(how.tty ? text : text.replace(/\r?\n/g, '\r\n'));
        };
        child.stdout.on('data', forward);
        child.stderr.on('data', forward);
        child.stdin.on('error', () => {
          // The shell is gone.
        });
        return {
          shell,
          onData: (listener) => {
            listeners.push(listener);
          },
          onExit: (listener) => {
            child.once('close', (code) => {
              listener(code);
            });
          },
          write: (data) => {
            // A terminal sends CR for Enter; a shell on a pipe reads lines (a TTY turns CR into a newline itself).
            child.stdin.write(how.tty ? data : data.replace(/\r(?!\n)/g, '\n'));
          },
          resize: () => {
            // Pipes carry no window size: the size is set once, at spawn (script(1)'s `stty`), or not at all.
          },
          kill: () => {
            // An interactive shell ignores SIGTERM but exits on hangup, like a closed terminal; SIGKILL if it lingers.
            const signal = (name: NodeJS.Signals) => {
              if (child.exitCode !== null || child.signalCode !== null) return;
              try {
                if (child.pid !== undefined && !windows) process.kill(-child.pid, name);
                else child.kill(name);
              } catch {
                // Already gone.
              }
            };
            signal('SIGHUP');
            setTimeout(() => {
              signal('SIGKILL');
            }, 1_000).unref();
          },
        };
      }, shell);
    },
  };
}

export function createPipePtyAdapter(fs: NodeFs): PtyAdapter {
  return pipedAdapter(fs, {
    command: (shell) => ({ file: shell, args: process.platform === 'win32' ? [] : ['-i'] }),
    env: (spec) => ({ TERM: 'dumb', COLUMNS: String(spec.cols), LINES: String(spec.rows) }),
    tty: false,
  });
}

const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/**
 * A real TTY with no native module: util-linux's script(1) opens a pseudo-terminal, runs the shell on it and relays
 * it over our pipes. Colours, line editing, job control, password prompts and full-screen programs work; the window
 * size is the one asked for at spawn (`stty`), since a pipe cannot carry a resize. Linux only (BSD script differs).
 */
export function createScriptPtyAdapter(fs: NodeFs, script = 'script'): PtyAdapter {
  return pipedAdapter(fs, {
    command: (shell, spec) => ({
      file: script,
      args: [
        '-q',
        '-f',
        '-e',
        '-c',
        `stty cols ${String(spec.cols)} rows ${String(spec.rows)} 2>/dev/null; exec ${quoted(shell)} -i`,
        '/dev/null',
      ],
    }),
    env: () => ({ TERM: 'xterm-256color' }),
    tty: true,
  });
}

/** script(1) on PATH, on Linux (util-linux's; macOS and the BSDs ship another with other flags). */
export function findScript(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  if (process.platform !== 'linux') return null;
  for (const dir of (env['PATH'] ?? '').split(':')) {
    if (dir === '') continue;
    const candidate = join(dir, 'script');
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}

/** The best terminal this machine offers without a native module: a TTY through script(1), else the pipe shell. */
export function defaultPtyAdapter(
  fs: NodeFs,
  env: Readonly<Record<string, string | undefined>> = process.env,
): PtyAdapter {
  const script = findScript(env);
  return script === null ? createPipePtyAdapter(fs) : createScriptPtyAdapter(fs, script);
}

/**
 * The best terminal this machine offers, its shell started through `prefix`: a sandbox's command line up to the shell
 * (bubblewrap's arguments, its `--chdir`, then `--`), so the shell and everything it starts run inside it. A TTY
 * through script(1) where there is one (script itself runs outside; it only relays the pseudo-terminal), else the pipe
 * shell. An empty prefix is `defaultPtyAdapter`.
 */
export function prefixedPtyAdapter(
  fs: NodeFs,
  prefix: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): PtyAdapter {
  const [file, ...args] = prefix;
  if (file === undefined) return defaultPtyAdapter(fs, env);
  const script = findScript(env);
  if (script === null)
    return pipedAdapter(fs, {
      command: (shell) => ({ file, args: [...args, shell, '-i'] }),
      env: (spec) => ({ TERM: 'dumb', COLUMNS: String(spec.cols), LINES: String(spec.rows) }),
      tty: false,
    });
  return pipedAdapter(fs, {
    command: (shell, spec) => ({
      file: script,
      args: [
        '-q',
        '-f',
        '-e',
        '-c',
        `stty cols ${String(spec.cols)} rows ${String(spec.rows)} 2>/dev/null; exec ${[...prefix, shell].map(quoted).join(' ')} -i`,
        '/dev/null',
      ],
    }),
    env: () => ({ TERM: 'xterm-256color' }),
    tty: true,
  });
}
