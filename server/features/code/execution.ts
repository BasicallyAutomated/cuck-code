/**
 * Where a project's commands run (A1.13). The code module reads and writes files on the hub, in the project's folder
 * under the storage root (data only, through the tool host's confinement), and RUNS nothing there: every command,
 * every git invocation and every terminal goes to the project's sandbox through the runner
 * (server/features/sandboxes). A repository's own config (`core.fsmonitor`, filters, hooks) is code from the
 * repository, so git never runs on the hub for a project.
 *
 *   sandboxExecution   the old hosted build: the sandbox (./sandbox-execution.ts)
 *   localExecution     local mode (one person, their own folder: the desktop app or the CLI, the person's own
 *                      machine), processes on this machine like the CLI's tool host
 */
import type { HostProcesses, PtyAdapter, PtySpawnSpec } from '../../../packages/tool-host/src/host/types.ts';
import type { GitSpawn } from '../../../packages/tool-host/src/node/git.ts';
import { defaultPtyAdapter, NodeFs, NodeProcesses } from '../../../packages/tool-host/src/node/index.ts';

/** A terminal's output and end, as the module streams them. */
export interface TerminalSink {
  readonly data: (chunk: string) => void;
  readonly exit: (exitCode: number | null) => void;
}

export interface OpenedTerminal {
  readonly shell: string;
  input(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  /** Ends it; resolves with its exit code when known. */
  close(): Promise<number | null>;
}

export interface Execution {
  /** Where commands see the project root (`/work` in a sandbox, the folder itself locally). */
  readonly printedRoot: string;
  /** The environment commands are scrubbed from (the sandbox's own, never the hub's). */
  readonly baseEnv: Readonly<Record<string, string>>;
  readonly processes: HostProcesses;
  /** Git through the sandbox; undefined runs it locally (local mode). */
  readonly gitSpawn: GitSpawn | undefined;
  openTerminal(
    size: { readonly cols: number; readonly rows: number; readonly cwd: string },
    sink: TerminalSink,
  ): Promise<OpenedTerminal>;
}

/** The environment a sandbox gives its commands (the template's PATH and HOME, a UTF-8 locale). */
export const SANDBOX_ENV: Readonly<Record<string, string>> = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/tmp',
  LANG: 'C.UTF-8',
};

/** Local mode: the person's own machine runs the commands, in the project's folder (the CLI's model). */
export async function localExecution(root: string): Promise<Execution> {
  const fs = await NodeFs.create(root);
  // A TTY through script(1) where it is installed (Linux, the serve image), else the line-oriented pipe shell.
  const pty: PtyAdapter = defaultPtyAdapter(fs);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  return {
    printedRoot: fs.root,
    baseEnv: env,
    processes: new NodeProcesses(fs),
    gitSpawn: undefined,
    openTerminal(size, sink) {
      return Promise.resolve(openLocalTerminal(pty, { cwd: size.cwd, cols: size.cols, rows: size.rows, env }, sink));
    },
  };
}

/**
 * A terminal on this machine through `pty` (the person's own: the Code tab's in a project's folder, and "This
 * machine"'s on the Machines page, server/features/machines/host-terminal.ts), its output and end to `sink`.
 */
export function openLocalTerminal(pty: PtyAdapter, spec: PtySpawnSpec, sink: TerminalSink): OpenedTerminal {
  const process = pty.spawn(spec);
  process.onData(sink.data);
  let exitCode: number | null = null;
  const exited = new Promise<number | null>((resolve) => {
    process.onExit((code) => {
      exitCode = code;
      sink.exit(code);
      resolve(code);
    });
  });
  return {
    shell: process.shell,
    input: (data) => {
      process.write(data);
      return Promise.resolve();
    },
    resize: (cols, rows) => {
      process.resize(cols, rows);
      return Promise.resolve();
    },
    async close() {
      process.kill();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2_000))]);
      return exitCode;
    },
  };
}

/**
 * The environment a sandbox's COMMANDS see, with what a shell's `git` needs there: HOME is /tmp (no `.gitconfig`
 * survives, none is the person's), so the author and committer come from the same identity `commit_changes` uses, and
 * the project's folder is a safe directory (the files belong to another user than the one the command runs as).
 * Names to pass through the host's scrub are `names` (GIT_AUTHOR_* and the config keys look like secrets to it).
 */
export function withGitEnv(
  base: Readonly<Record<string, string>>,
  identity: { readonly name: string; readonly email: string },
  root: string,
): { readonly env: Record<string, string>; readonly names: readonly string[] } {
  const start = Number.parseInt(base['GIT_CONFIG_COUNT'] ?? '0', 10) || 0;
  const added: Record<string, string> = {
    GIT_AUTHOR_NAME: identity.name,
    GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name,
    GIT_COMMITTER_EMAIL: identity.email,
    GIT_CONFIG_COUNT: String(start + 1),
    [`GIT_CONFIG_KEY_${String(start)}`]: 'safe.directory',
    [`GIT_CONFIG_VALUE_${String(start)}`]: root,
  };
  return { env: { ...base, ...added }, names: Object.keys(added) };
}
