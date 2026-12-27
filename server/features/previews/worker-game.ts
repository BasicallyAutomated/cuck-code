/**
 * A page's game server in a WORKER's sandbox (A2c.4; DESIGN § Hosting › 3: the hub's container has 6 GB of RAM, so
 * game servers for public sessions should run on a worker, not the hub). The page's settings name the machine and the
 * project's folder there; the person who named them is who the server runs as.
 *
 *  - Each server is one Sandbox LEASE on that machine (server/features/machines/service.ts › startLease), taken when
 *    the first player joins and ended when the server stops: the machine's rules decide at every start (a person
 *    below Sandbox there, a machine turned off, revoked or offline: the join is refused, 503), and every call it makes
 *    is in the lease's tool audit. The worker runs the session in its runner's container for that folder: network
 *    none, the sandbox user, the lease's profile (its CPU and memory caps).
 *  - The server process is started detached inside the sandbox (the session's command calls are capped at ten
 *    minutes, a game is not), under `timeout -s KILL <cap>`: the backstop past the hub's own timer, the way the hub's
 *    runner caps its exec. A waiter call notices it exiting on its own; `stop` kills its process tree, TERM then KILL.
 *  - Players reach its port only through protocol 1.3 port forwards on the lease (server/features/machines/port.ts):
 *    a worker that does not announce them is refused before any lease is taken.
 */
import { randomUUID } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { probeArgv } from '../../../runner/src/preview/bridge.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { openLeasePort, WorkerPortSocket } from '../machines/port.ts';
import { MachineRefusal, type Actor, type MachinesService } from '../machines/service.ts';
import type { GameHost } from './game-host.ts';
import { JoinRefused } from './multiplayer.ts';
import type { RunningProcess } from './processes.ts';

const PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const KILL_GRACE_MS = 1_500;
/** A waiter call lasts at most this many seconds (under the session's ten-minute command cap), then another follows. */
const WAIT_SLICE_SECONDS = 540;
const PROBE_TIMEOUT_MS = 15_000;

/** Where a page's game server runs when it is not the hub: the machine and the project's folder on it. */
export interface WorkerGamePlace {
  readonly machineId: string;
  readonly folder: string;
  /** Who named the machine: the lease is theirs (their level there decides). */
  readonly userId: string;
}

export interface WorkerGameOptions {
  /** verify-mp-worker's port-left-open mutant: a player stream that never ends its forward. */
  readonly Socket?: new (...args: ConstructorParameters<typeof WorkerPortSocket>) => WorkerPortSocket;
}

const quote = (argument: string): string => `'${argument.replace(/'/g, `'\\''`)}'`;
const shellLine = (argv: readonly string[]): string => argv.map(quote).join(' ');

// Kills the tree under the pid in file `$1` with signal `$2`, children first (as ./processes.ts).
const KILL =
  't() { for c in $(grep -l "^PPid:[[:space:]]*$1\\$" /proc/[0-9]*/status 2>/dev/null | cut -d/ -f3); do t "$c" "$2"; done; kill "-$2" "$1" 2>/dev/null; }; ' +
  '[ -f "$1" ] && t "$(cat "$1")" "$2"; true';

/** Takes the lease (refused as `JoinRefused` 503) and answers the game host over it. */
export async function workerGameHost(
  machines: MachinesService,
  place: WorkerGamePlace,
  pageId: string,
  options: WorkerGameOptions = {},
): Promise<GameHost> {
  const refused = machines.portRefusal(place.machineId);
  if (refused !== null) throw new JoinRefused(503, `The game server’s machine cannot host it: ${refused}`);
  // The page's person (accounts phase 5: at their own level there, from their rows).
  const actor: Actor = await machines.personOf(place.userId);
  let lease: LeasedHost;
  try {
    lease = await machines.startLease(actor, {
      machineId: place.machineId,
      level: 'sandbox',
      purpose: `game server · page ${pageId}`,
      root: place.folder,
      mode: 'ask',
      // The page's person decided to run this server here; the worker's deny list and its sandbox still apply.
      onPermission: () => Promise.resolve('allow_once'),
    });
  } catch (error) {
    if (error instanceof MachineRefusal) throw new JoinRefused(503, error.message);
    throw new JoinRefused(503, 'The game server’s machine did not open a sandbox.');
  }
  let released = false;
  const sh = async (
    command: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ readonly exitCode: number | null; readonly stdout: string } | null> => {
    const result = await lease
      .call(
        { id: randomUUID(), tool: 'cmd.run', input: { command, timeoutMs } },
        signal === undefined ? {} : { signal },
      )
      .catch(() => null);
    if (result?.ok !== true) return null;
    const output = result.output as { exitCode?: number | null; stdout?: string };
    return { exitCode: output.exitCode ?? null, stdout: output.stdout ?? '' };
  };
  const listening = async (port: number): Promise<boolean> =>
    (await sh(shellLine(probeArgv(port)), PROBE_TIMEOUT_MS))?.exitCode === 0;
  const host: GameHost = {
    where: 'worker',
    listening,
    async waitListening(port, timeoutMs, done) {
      const state = { exited: false };
      void done.then(() => {
        state.exited = true;
      });
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && !state.exited && !released) {
        if (await listening(port)) return true;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      return false;
    },
    start(key, argv, port, capSeconds) {
      return startDetached(sh, key, argv, port, capSeconds);
    },
    connect(port): Promise<Duplex> {
      try {
        return Promise.resolve(openLeasePort(machines, lease.lease.id, port, options.Socket));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    async release() {
      if (released) return;
      released = true;
      await machines.endLease(lease.lease.id, actor, 'done');
    },
  };
  return host;
}

type Shell = (
  command: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<{ readonly exitCode: number | null; readonly stdout: string } | null>;

/** Starts `argv` detached in the sandbox, its pid in a file per `key`; `done` when it is gone. */
function startDetached(
  sh: Shell,
  key: string,
  argv: readonly string[],
  port: number,
  capSeconds: number,
): RunningProcess {
  const pid = `/tmp/.cc-game-${key}`;
  const env = ['/usr/bin/env', '-i', `PATH=${PATH}`, `PORT=${String(port)}`, 'HOME=/work'];
  const start = [
    `p=${quote(pid)}; rm -f "$p"`,
    // The backstop: `timeout` (coreutils) kills it at the cap even if the hub never asks; without it, the hub's timer.
    `if command -v timeout >/dev/null 2>&1; then cap="timeout -s KILL ${String(capSeconds)}"; else cap=""; fi`,
    `cd /work && ${shellLine(env)} $cap ${shellLine(argv)} </dev/null >"$p.log" 2>&1 &`,
    'echo $! > "$p"',
  ].join('\n');
  const gone = [
    `p=${quote(pid)}; end=$(( $(date +%s) + ${String(WAIT_SLICE_SECONDS)} ))`,
    'alive() { [ -f "$p" ] && kill -0 "$(cat "$p")" 2>/dev/null; }',
    'while alive && [ "$(date +%s)" -lt "$end" ]; do sleep 1; done',
    'if alive; then echo cc-alive; else echo cc-gone; fi',
  ].join('\n');
  const stopped = new AbortController();
  const started = sh(start, 30_000);
  const done: Promise<null> = (async () => {
    if ((await started)?.exitCode !== 0) return null;
    // One waiter at a time, each inside the session's command cap; a lease gone (the sandbox with it) ends it.
    while (!stopped.signal.aborted) {
      const waited = await sh(gone, (WAIT_SLICE_SECONDS + 30) * 1000, stopped.signal);
      // No answer: the lease (and the sandbox session with it) is gone, so is the server's way in.
      if (!waited?.stdout.includes('cc-alive')) break;
    }
    return null;
  })();
  let ended = false;
  void done.then(() => {
    ended = true;
  });
  const kill = (signal: 'TERM' | 'KILL') => sh(`set -- ${quote(pid)} ${signal}\n${KILL}`, 30_000);
  return {
    done,
    async stop() {
      await started;
      if (!ended) {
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
      }
      stopped.abort();
      await sh(`rm -f ${quote(pid)} ${quote(`${pid}.log`)}`, 10_000);
    },
  };
}
