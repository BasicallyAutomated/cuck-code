/**
 * Long-running processes the hub starts in a project's sandbox: a dev server woken by a preview's first visit (A2c.1)
 * and a game server started by its first player (A2c.4). Each is one runner `exec` that lasts as long as the process
 * (the runner counts it as a command in flight, so the sandbox is not stopped while it runs), with a wall-clock cap
 * past which the runner stops the sandbox itself (the backstop: the hub's own timer kills the process first).
 *
 *  - The process's argv is the project's (validated: no NUL, bounded); it runs through `env -i` with a fixed PATH and
 *    `PORT=<port>`, never a shell line the hub assembled from someone's text. A dev server in a project with a network
 *    also gets the egress proxy's variables, naming it as the preview (`previewProxyEnv`): its outside calls go
 *    through the project's allow and block lists like any command's, and land on the data trail as the preview's own
 *    rows, not the sandbox's (A4b.2). A game server never gets them: its sandbox stays network `none`.
 *  - Its shell writes its pid into the sandbox's own /tmp, so `stop` kills its process tree from a second exec (the
 *    engine has no call that kills one exec), children first, TERM then KILL.
 *  - `listening` asks whether something answers on the port inside the sandbox (runner/src/preview/bridge.ts).
 */
import type { CodeProjectNetwork } from '../../../src/api/contract/index.ts';
import { PREVIEW_PROXY_USER, proxyEnv } from '../../../runner/src/egress/relay.ts';
import { probeArgv } from '../../../runner/src/preview/bridge.ts';
import type { ExecResult, SandboxService } from '../sandboxes/service.ts';

const WORK = '/work';
const PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const KILL_GRACE_MS = 1_500;
const MAX_ARGS = 32;
const MAX_ARG = 1024;

// `$1` the pid file; then the command's argv. The pid file goes when the command ends.
const RUN = 'p="$1"; shift; printf %s "$$" > "$p"; "$@" < /dev/null; s=$?; rm -f "$p"; exit "$s"';

// Kills the tree under the pid in file `$1` with signal `$2`, children first.
const KILL = [
  't() { for c in $(grep -l "^PPid:[[:space:]]*$1\\$" /proc/[0-9]*/status 2>/dev/null | cut -d/ -f3); do t "$c" "$2"; done; kill "-$2" "$1" 2>/dev/null; }',
  '[ -f "$1" ] && t "$(cat "$1")" "$2"; true',
].join('\n');

/**
 * The proxy variables a preview's dev server starts with in a project whose network is `network`: none when it is
 * off (the sandbox has no network), else the sandbox's own with the preview's name in them.
 */
export const devServerEnv = (network: CodeProjectNetwork): readonly string[] =>
  network === 'off' ? [] : proxyEnv(PREVIEW_PROXY_USER);

/** Refuses an argv the hub will not run (empty, too long, a NUL). */
export function checkCommand(argv: readonly string[]): string | null {
  if (argv.length === 0) return 'The command is empty.';
  if (argv.length > MAX_ARGS) return `At most ${String(MAX_ARGS)} arguments.`;
  for (const arg of argv) {
    if (arg.length === 0 || arg.length > MAX_ARG || arg.includes('\0'))
      return 'An argument is empty, too long or has a NUL.';
  }
  return null;
}

export interface RunningProcess {
  /** Resolves when the process ends (its exec's answer; `timedOut` when the runner's backstop stopped the sandbox). */
  readonly done: Promise<ExecResult | null>;
  stop(): Promise<void>;
}

/** Starts `argv` in the sandbox; the pid file is per `key` (a project or a page). */
export function startProcess(
  sandboxes: SandboxService,
  target: { readonly runnerId: string; readonly sandboxId: string },
  key: string,
  argv: readonly string[],
  port: number,
  capSeconds: number,
  /** More `NAME=value` lines for the process (a dev server's proxy variables); none by default. */
  env: readonly string[] = [],
): RunningProcess {
  const pidFile = `/tmp/.cc-preview-${key}`;
  const command = [
    '/usr/bin/env',
    '-i',
    `PATH=${PATH}`,
    `PORT=${String(port)}`,
    'HOME=/work',
    ...env,
    '/bin/sh',
    '-c',
    RUN,
  ];
  const done = sandboxes
    .exec(target.runnerId, target.sandboxId, [...command, 'cc-serve', pidFile, ...argv], WORK, capSeconds)
    .catch(() => null);
  const kill = (signal: 'TERM' | 'KILL') =>
    sandboxes
      .exec(target.runnerId, target.sandboxId, ['/bin/sh', '-c', KILL, 'cc-kill', pidFile, signal], WORK, 30)
      .catch(() => undefined);
  let ended = false;
  void done.then(() => {
    ended = true;
  });
  return {
    done,
    async stop() {
      if (ended) return;
      await kill('TERM');
      const finished = await Promise.race([
        done.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => {
            resolve(false);
          }, KILL_GRACE_MS),
        ),
      ]);
      if (!finished) await kill('KILL');
    },
  };
}

/** Whether something listens on `port` inside the sandbox. */
export async function listening(
  sandboxes: SandboxService,
  target: { readonly runnerId: string; readonly sandboxId: string },
  port: number,
): Promise<boolean> {
  try {
    const result = await sandboxes.exec(target.runnerId, target.sandboxId, [...probeArgv(port)], WORK, 15);
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

/** Waits until `port` answers inside the sandbox, or `timeoutMs` passes, or `done` resolves (it exited). */
export async function waitListening(
  sandboxes: SandboxService,
  target: { readonly runnerId: string; readonly sandboxId: string },
  port: number,
  timeoutMs: number,
  done?: Promise<unknown>,
): Promise<boolean> {
  const state = { exited: false };
  void done?.then(() => {
    state.exited = true;
  });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !state.exited) {
    if (await listening(sandboxes, target, port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}
