/**
 * Language servers on Node: a server is a child process with piped stdio, started without a shell in the project
 * folder with the host's scrubbed environment, in its own process group (POSIX) so stopping the host stops the
 * server and whatever it started (tsserver). `detectLanguageServers` finds the servers a project can use: today
 * TypeScript/JavaScript through `typescript-language-server`, from the project's own `node_modules/.bin`, and with
 * `searchPath` also from the PATH of the environment the host runs with (a sandbox image or a worker that installs it
 * there asks for that; a host never picks up a stray global server by accident).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { LanguageServerSpec, LspProcess } from './client.ts';
import type { HostLanguageServers, LspSpawner } from './servers.ts';

const WINDOWS = process.platform === 'win32';
const KILL_GRACE_MS = 2_000;

/** The extensions and language ids `typescript-language-server` handles. */
export const TYPESCRIPT_LANGUAGE_IDS: Readonly<Record<string, string>> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascriptreact',
};

/** The TypeScript server spec for a `typescript-language-server` binary (and, optionally, which tsserver it runs). */
export function typescriptServer(binary: string, tsserverPath?: string): LanguageServerSpec {
  return {
    id: 'typescript',
    extensions: Object.keys(TYPESCRIPT_LANGUAGE_IDS),
    command: [binary, '--stdio'],
    languageIds: TYPESCRIPT_LANGUAGE_IDS,
    ...(tsserverPath === undefined ? {} : { initializationOptions: { tsserver: { path: tsserverPath } } }),
  };
}

function isFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** `name` in the project's `node_modules/.bin`, else (with `searchPath`) on `PATH`; null when neither has it. */
export function findBinary(
  name: string,
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  searchPath = true,
): string | null {
  const names = WINDOWS ? [`${name}.cmd`, `${name}.exe`] : [name];
  for (const file of names) {
    const local = path.join(root, 'node_modules', '.bin', file);
    if (isFile(local)) return local;
  }
  if (!searchPath) return null;
  const folders = env['PATH'] ?? env['Path'] ?? '';
  for (const folder of folders.split(path.delimiter)) {
    if (folder === '') continue;
    for (const file of names) {
      const candidate = path.join(folder, file);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/** The servers this project can use (none: the host does not announce the `lsp.*` tools). */
export function detectLanguageServers(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly searchPath?: boolean } = {},
): LanguageServerSpec[] {
  const typescript = findBinary('typescript-language-server', root, env, options.searchPath ?? false);
  return typescript === null ? [] : [typescriptServer(typescript)];
}

class NodeLspProcess implements LspProcess {
  readonly #child: ReturnType<typeof spawn>;
  #exited = false;
  readonly #exitListeners: ((code: number | null) => void)[] = [];

  constructor(spec: LanguageServerSpec, cwd: string, env: Readonly<Record<string, string>>) {
    const [program, ...args] = spec.command;
    if (program === undefined) throw new Error('a language server needs a command');
    const batch = WINDOWS && /\.(cmd|bat)$/i.test(program);
    // A Windows batch shim (`.cmd`) only runs through cmd.exe; its arguments are the host's setting, never input.
    this.#child = batch
      ? spawn('cmd.exe', ['/d', '/s', '/c', [program, ...args].map((part) => `"${part}"`).join(' ')], {
          cwd,
          env: { ...env },
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
          windowsVerbatimArguments: true,
        })
      : spawn(program, args, {
          cwd,
          env: { ...env },
          stdio: ['pipe', 'pipe', 'ignore'],
          detached: !WINDOWS,
          windowsHide: true,
        });
    this.#child.on('exit', (code) => {
      this.#finish(code);
    });
    this.#child.on('error', () => {
      this.#finish(null);
    });
    this.#child.stdin?.on('error', () => undefined);
  }

  #finish(code: number | null): void {
    if (this.#exited) return;
    this.#exited = true;
    for (const listener of this.#exitListeners) listener(code);
  }

  write(bytes: Uint8Array): void {
    if (this.#exited) return;
    this.#child.stdin?.write(bytes);
  }

  onData(listener: (chunk: Uint8Array) => void): void {
    this.#child.stdout?.on('data', (chunk: Buffer) => {
      listener(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    });
  }

  onExit(listener: (code: number | null) => void): void {
    if (this.#exited) listener(null);
    else this.#exitListeners.push(listener);
  }

  kill(): void {
    if (this.#exited) return;
    const pid = this.#child.pid;
    if (pid === undefined) return;
    if (WINDOWS) {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      return;
    }
    const signalGroup = (signal: NodeJS.Signals) => {
      try {
        process.kill(-pid, signal);
      } catch {
        // Already gone.
      }
    };
    signalGroup('SIGTERM');
    const timer = setTimeout(() => {
      if (!this.#exited) signalGroup('SIGKILL');
    }, KILL_GRACE_MS);
    timer.unref();
  }
}

export const nodeLspSpawner: LspSpawner = {
  spawn: (spec, options) => new NodeLspProcess(spec, options.cwd, options.env),
};

/** The servers of a Node host whose project is `root` (absolute), for `languageServerHost` (./index.ts). */
export function nodeLanguageServers(root: string, servers: readonly LanguageServerSpec[]): HostLanguageServers {
  const resolved = existsSync(root) ? realpathSync(root) : root;
  return {
    servers,
    spawner: nodeLspSpawner,
    rootAbsolute: root,
    rootSpec: { roots: resolved === root ? [root] : [root, resolved], caseInsensitive: WINDOWS },
  };
}
