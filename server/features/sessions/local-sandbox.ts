/**
 * The agent's commands in local mode run in a sandbox by default (2026-11-17, Q3: sandboxed commands are
 * optional and default ON; direct control of the machine stays available). On Linux the sandbox is bubblewrap in an
 * unprivileged user namespace, the same tool the hermetic runs use (runner/src/hermetic/isolation.ts):
 *
 *  - no network but loopback (`--unshare-net`), unless the session's mode is `sandbox-net` (`network`); without it, a
 *    project whose network is on reaches the internet only through this machine's egress proxy for the project
 *    (`egress`, ../sandbox-egress/local-proxy.ts): a relay on the namespace's 127.0.0.1:3128 and `HTTP_PROXY` /
 *    `HTTPS_PROXY` for the command, every request decided by the project's Internet settings and written down;
 *  - the project's proxy socket bound in read-only in every mode (the agent's browser sends a page's requests there),
 *    and the session's own run folder writable (`writable`: the browser's session socket);
 *  - the whole filesystem read-only, except the project folder and a private, empty /tmp;
 *  - a lane's or a worker's tree LENT the project's installed dependencies (../lanes/snapshot-trees.ts: links into the
 *    project's `node_modules`, which the hidden projects root would hide) has those folders bound back READ-ONLY at
 *    their own paths, so its typecheck and tests run (2026-12-14: a worker's tree had no `.bin`, typescript or vitest);
 *  - HIDDEN (2026-11-26, after a sandboxless agent opened the app's own database): the app's data folder (its
 *    database, its secret key, every other project) and the home's credential stores (`HOME_SECRETS`) read as empty;
 *  - its own processes only (`--unshare-pid`): the app's own environment (its vendor keys) is not in its /proc;
 *  - the command's own working directory, inside the project folder.
 *
 * Package managers keep their caches in the private /tmp (the home is read-only in here), so an install works with
 * the network and starts clean each command; pnpm's store is the app's local one when given (`packageStore`,
 * 2026-12-02): writable, and on the same local disk as the agents' trees, so an install there hard-links instead of
 * copying (or of falling back to a store on the project share).
 *
 * `LOCAL_SANDBOX=off` runs them directly on this machine (with its settings and network). A machine that cannot make
 * the namespace (no bubblewrap, a kernel that refuses user namespaces, Windows) runs them directly too, and the log
 * says so once. Accounts phase 5: only for one of this app's admins. Anyone else's commands and Code tab terminal run
 * in the sandbox or not at all (`NO_SANDBOX_COMMANDS`, `refusedProcesses`); an admin's terminal is theirs.
 *
 * In a container (the serve image) bubblewrap needs the container to allow user namespaces: an AppArmor profile with
 * `userns`, a seccomp profile that adds the namespace calls, and the unmasked /proc (docs/design/deploy/apphost).
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../../packages/tool-host/src/host/types.ts';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import { lentSources } from '../lanes/snapshot-trees.ts';

const run = promisify(execFile);

let probed: Promise<string | null> | null = null;

/** The bubblewrap binary when it can really make a namespace here (probed once per process), else null. */
export function sandboxTool(): Promise<string | null> {
  probed ??= (async () => {
    if (process.platform !== 'linux') return null;
    for (const candidate of ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap']) {
      try {
        await access(candidate);
        await run(candidate, ['--ro-bind', '/', '/', '--unshare-net', '--die-with-parent', '--', '/bin/true'], {
          timeout: 10_000,
        });
        return candidate;
      } catch {
        // Not here, or the kernel refused the namespace (Ubuntu's AppArmor restriction, a container).
      }
    }
    return null;
  })();
  return probed;
}

/** What a sandbox lets a command have beyond its project folder. */
export interface SandboxOptions {
  /** The network (`sandbox-net`); default none but loopback. */
  readonly network?: boolean;
  /** Folders and files that read as empty in it (the app's data folder; missing ones are skipped). */
  readonly hide?: readonly string[];
  /**
   * The project's egress proxy on this machine (../sandbox-egress/local-proxy.ts): its folder is bound in read-only;
   * with `proxyCommands` (a sandbox without the internet, the project's network on) every command runs behind the
   * relay with the proxy variables set.
   */
  readonly egress?: {
    readonly dir: string;
    readonly socket: string;
    readonly relay: string;
    readonly proxyCommands: boolean;
  };
  /** Folders bound in writable besides the project (the session's run folder, its project's trees folder). */
  readonly writable?: readonly string[];
  /** pnpm's store (`npm_config_store_dir`), bound in writable: a local folder beside the trees (missing: skipped). */
  readonly packageStore?: string;
}

/** The proxy variables of a command behind the relay (lower case too: curl and wget read those). */
export function commandProxyEnv(port: number): Readonly<Record<string, string>> {
  const url = `http://127.0.0.1:${String(port)}`;
  const local = 'localhost,127.0.0.1,::1';
  return {
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    http_proxy: url,
    https_proxy: url,
    NO_PROXY: local,
    no_proxy: local,
  };
}

/** The relay's port inside a sandbox without the internet (its loopback is its own). */
export const COMMAND_PROXY_PORT = 3128;

/** The home's credential stores, hidden in every sandbox (the ones that exist). */
export const HOME_SECRETS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.password-store',
  '.local/share/keyrings',
  '.config/gcloud',
  '.config/gh',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  '.mozilla',
  '.claude',
  '.codex',
  '.netrc',
  '.git-credentials',
  '.npmrc',
  '.pypirc',
  '.claude.json',
] as const;

const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * The git directory a working tree's `.git` FILE points at (`gitdir: …`), and the repository's common folder that
 * holds its objects: a tree whose repository is elsewhere needs both writable, or git fails in it. None for a plain
 * repository (its `.git` folder is under the root already).
 */
function gitDirsOf(root: string): string[] {
  const dotGit = join(root, '.git');
  try {
    if (!statSync(dotGit).isFile()) return [];
    const line = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
    if (line === undefined) return [];
    const gitDir = resolve(root, line);
    const common = join(gitDir, 'commondir');
    const commonDir = existsSync(common)
      ? resolve(gitDir, readFileSync(common, 'utf8').trim())
      : dirname(dirname(gitDir));
    return [...new Set([gitDir, commonDir])].filter((dir) => existsSync(dir) && !inside(dir, root));
  } catch {
    return [];
  }
}

/** bubblewrap's arguments for a command confined to `root` (a later bind sits on top of the read-only root). */
export function sandboxArgs(root: string, options: SandboxOptions = {}): string[] {
  const home = homedir();
  const hidden = [...(options.hide ?? []), ...HOME_SECRETS.map((name) => join(home, name))]
    .map((path) => resolve(path))
    // Nothing inside the project is hidden; a hidden parent of it is fine (the project is bound back over it).
    .filter((path, index, all) => all.indexOf(path) === index && !inside(path, root) && existsSync(path));
  const hides = hidden.flatMap((path) => {
    try {
      return statSync(path).isDirectory() ? ['--tmpfs', path] : ['--ro-bind', '/dev/null', path];
    } catch {
      return [];
    }
  });
  return [
    '--die-with-parent',
    '--unshare-pid',
    '--unshare-ipc',
    ...(options.network === true ? [] : ['--unshare-net']),
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    ...hides,
    // The project's installed dependencies a lent tree links into (`lentSources`), read-only, before any writable bind.
    ...lentSources(root).flatMap((dir) => ['--ro-bind', dir, dir]),
    // The project's egress proxy (read-only) and the session's run folder, at the paths they have here.
    ...(options.egress === undefined || !existsSync(options.egress.dir)
      ? []
      : ['--ro-bind', options.egress.dir, options.egress.dir]),
    ...(options.writable ?? []).filter((dir) => existsSync(dir)).flatMap((dir) => ['--bind', dir, dir]),
    ...(options.packageStore === undefined || !existsSync(options.packageStore)
      ? []
      : [
          '--bind',
          options.packageStore,
          options.packageStore,
          '--setenv',
          'npm_config_store_dir',
          options.packageStore,
        ]),
    ...(options.egress?.proxyCommands === true && options.network !== true
      ? Object.entries(commandProxyEnv(COMMAND_PROXY_PORT)).flatMap(([name, value]) => ['--setenv', name, value])
      : []),
    '--bind',
    root,
    root,
    ...gitDirsOf(root).flatMap((dir) => ['--bind', dir, dir]),
    // The home is read-only here (and missing for a container's app user): config and caches go to the private /tmp,
    // so a program that writes its settings or crash reports on start (Chromium did, crashing at every hand-run in
    // local test 2) still starts.
    ...(existsSync(home) ? [] : ['--dir', '/tmp/home', '--setenv', 'HOME', '/tmp/home']),
    '--setenv',
    'XDG_CONFIG_HOME',
    '/tmp/.config',
    '--setenv',
    'npm_config_cache',
    '/tmp/.npm',
    '--setenv',
    'XDG_CACHE_HOME',
    '/tmp/.cache',
    '--setenv',
    'PIP_CACHE_DIR',
    '/tmp/.cache/pip',
  ];
}

/** The shell commands run in inside it: bash where there is one, as outside (packages/tool-host/src/node/shell.ts). */
const SHELL = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';

/** Commands of `inner` (a POSIX host's), each in bubblewrap's namespace with only `root` writable. */
export function sandboxedProcesses(
  inner: HostProcesses,
  tool: string,
  root: string,
  options: SandboxOptions = {},
): HostProcesses {
  const prefix = [tool, ...sandboxArgs(root, options)].map((argument) => inner.quote(argument)).join(' ');
  // Behind the project's proxy (a sandbox without the internet, its network on): the relay runs the command.
  const relay =
    options.egress?.proxyCommands === true && options.network !== true
      ? [process.execPath, options.egress.relay, options.egress.socket, String(COMMAND_PROXY_PORT), '--']
          .map((argument) => inner.quote(argument))
          .join(' ') + ' '
      : '';
  return {
    quote: (argument) => inner.quote(argument),
    run(spec: ProcessSpec): Promise<ProcessExit> {
      // The outer shell starts in the command's directory (inside `root`): the namespace keeps it as its own.
      const command = `exec ${prefix} --chdir "$PWD" -- ${relay}${SHELL} -c ${inner.quote(spec.command)}`;
      return inner.run({ ...spec, command });
    },
    // Long-lived children (a dev server) go through the same namespace: there is no unsandboxed side door.
    longLived: undefined,
  };
}

export type SandboxChoice =
  | { readonly kind: 'sandboxed'; readonly tool: string }
  | { readonly kind: 'direct'; readonly reason: 'off' | 'unavailable' };

/** What this machine does with the agent's commands: `LOCAL_SANDBOX`, and whether it can make the sandbox. */
export async function sandboxChoice(setting: 'on' | 'off'): Promise<SandboxChoice> {
  if (setting === 'off') return { kind: 'direct', reason: 'off' };
  const tool = await localSandboxSeams.tool();
  return tool === null ? { kind: 'direct', reason: 'unavailable' } : { kind: 'sandboxed', tool };
}

/** The bubblewrap probe, as a proof replaces it (null: a machine that makes no sandbox); production never does. */
export const localSandboxSeams: { tool: () => Promise<string | null> } = { tool: () => sandboxTool() };
export function resetLocalSandboxSeams(): void {
  localSandboxSeams.tool = () => sandboxTool();
}

/**
 * Accounts phase 5 (2026-12-01): what a
 * person who is not one of this app's admins is told when this machine makes no sandbox (LOCAL_SANDBOX=off, or no
 * bubblewrap namespace here). Their commands and their terminal never run directly on it.
 */
export const NO_SANDBOX_COMMANDS =
  'Only this app’s admins run commands on this machine without a sandbox, and it has none now (LOCAL_SANDBOX is off, or bubblewrap cannot make one here); ask an admin.';
export const NO_SANDBOX_TERMINAL =
  'Only this app’s admins open a terminal on this machine without a sandbox, and it has none now (LOCAL_SANDBOX is off, or bubblewrap cannot make one here); ask an admin.';
export const NO_SANDBOX_PREVIEW =
  'Only this app’s admins run a live preview’s dev server on this machine without a sandbox, and it has none now (LOCAL_SANDBOX is off, or bubblewrap cannot make one here); ask an admin.';

/** Commands that never run: each one is refused (`permission_denied`, reason `no_sandbox`) with `message`. */
export function refusedProcesses(inner: HostProcesses, message: string = NO_SANDBOX_COMMANDS): HostProcesses {
  return {
    quote: (argument) => inner.quote(argument),
    run: () => Promise.reject(new ToolFailure('permission_denied', message, { reason: 'no_sandbox' })),
    longLived: undefined,
  };
}

/**
 * This app's own data, hidden in a sandbox (`hide`): the database's folder (the database, its secret key, the vault),
 * the projects and worktrees roots (every other project; the sandbox's own folder is bound back) and the storage folder.
 * Relative settings resolve from the working directory, as the app's own do.
 */
export function appDataPathsOf(config: {
  readonly DATABASE_URL: string;
  readonly PROJECTS_ROOT: string;
  readonly WORKTREES_ROOT: string;
  readonly STORAGE_LOCAL_DIR: string;
}): string[] {
  const sqlite = /^sqlite:(.+)$/.exec(config.DATABASE_URL)?.[1];
  return [
    ...(sqlite === undefined || sqlite === ':memory:' ? [] : [dirname(resolve(sqlite))]),
    resolve(config.PROJECTS_ROOT),
    resolve(config.WORKTREES_ROOT),
    resolve(config.STORAGE_LOCAL_DIR),
  ];
}
