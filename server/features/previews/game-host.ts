/**
 * Where a page's game server runs (A2c.4; DESIGN § Hosting › 3. Multiplayer: the game server runs in "a …
 * sandbox (on the hub or a worker) with one published port, proxied through the hub"). ./multiplayer.ts drives the
 * server's life through this, the same way on either side:
 *
 *  - the HUB's sandbox (here): one long runner exec per server (./processes.ts), probed and reached through the
 *    runner's port forwards (./port-socket.ts);
 *  - this APP's own machine (`sandboxGameHost`, P.10): a Game HUB test run's server, in the local bubblewrap
 *    namespace, its one port exposed on loopback (../app-link/ops/game-server.ts);
 *  - a WORKER's sandbox (./worker-game.ts): a Sandbox lease on the machine the page names, the server started and
 *    probed through that lease, each player reached through protocol 1.3's port forward (server/features/machines/
 *    port.ts).
 *
 * Either way the sandbox keeps network `none`: the hub's one forwarded port is the only way in.
 */
import type { Duplex } from 'node:stream';
import { openStreamSandbox, type StreamSandbox } from '../sandboxes/local-stream.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { openLoopback } from './local-live.ts';
import type { Target } from './multiplayer.ts';
import { listening, startProcess, waitListening, type RunningProcess } from './processes.ts';

export interface GameHost {
  /** What the end of the game reads in the log and the verify: the hub, or a machine. */
  readonly where: 'hub' | 'worker' | 'app';
  /** Whether something answers on `port` in the sandbox. */
  listening(port: number): Promise<boolean>;
  /** Waits until `port` answers, `timeoutMs` passes, or `done` resolves (the process exited). */
  waitListening(port: number, timeoutMs: number, done: Promise<unknown>): Promise<boolean>;
  /** Starts the server's argv with PORT=`port`; `capSeconds` is the backstop past the hub's own timer. */
  start(key: string, argv: readonly string[], port: number, capSeconds: number): RunningProcess;
  /** One player's connection to `port` (proxied as the page's /ws). */
  connect(port: number): Promise<Duplex>;
  /** Gives the place back once the server stopped (a worker's lease ends; the hub's sandbox idles out). */
  release(): Promise<void>;
}

/** The hub's sandbox as a game host; `open` is the runner forward (./port-socket.ts › PortRouter.open). */
export function hubGameHost(
  sandboxes: SandboxService,
  target: Target,
  open: (target: Target, port: number) => Promise<Duplex>,
): GameHost {
  return {
    where: 'hub',
    listening: (port) => listening(sandboxes, target, port),
    waitListening: (port, timeoutMs, done) => waitListening(sandboxes, target, port, timeoutMs, done),
    start: (key, argv, port, capSeconds) => startProcess(sandboxes, target, key, argv, port, capSeconds),
    connect: (port) => open(target, port),
    release: () => Promise.resolve(),
  };
}

/** Where a local game server runs (P.10, cc354): this machine's network-`none` sandbox (bubblewrap). */
export interface LocalGameSandbox {
  /** The bubblewrap binary (../sessions/local-sandbox.ts `sandboxTool`). */
  readonly tool: string;
  /** The project's folder: the server's working directory and the only folder it may write. */
  readonly folder: string;
  /** Folders hidden from it (the person's home, this app's data, the other projects). */
  readonly hidden: readonly string[];
}

const PROBE_SETTLE_MS = 300;
const LOCAL_STOP_GRACE_MS = 3_000;

/**
 * A probe through the sandbox's exposed port: the outside listener always accepts, and the inside relay closes the
 * connection at once when nothing listens on the port in the namespace; one that stays open is the server answering.
 */
function probeExposed(port: number): Promise<boolean> {
  return openLoopback(port).then(
    (socket) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          socket.destroy();
          resolve(true);
        }, PROBE_SETTLE_MS);
        socket.once('close', () => {
          clearTimeout(timer);
          resolve(false);
        });
        socket.once('error', () => undefined);
        socket.resume();
      }),
    () => false,
  );
}

/**
 * This machine's sandbox as a game host (the linked app serving a Game HUB test run, P.10): one bubblewrap namespace
 * per server start, with its own network (nothing on the machine or outside is reachable) and its own processes,
 * the project folder its only writable place, and the server's ONE port exposed to this app on a loopback port of
 * its own. Stopping it kills the namespace (so the server's whole process tree) and closes that port.
 */
export function sandboxGameHost(sandbox: LocalGameSandbox): GameHost {
  let opened: Promise<StreamSandbox> | null = null;
  let exited: Promise<void> = Promise.resolve();
  const exposedPort = async (port: number): Promise<number | null> => {
    if (opened === null) return null;
    try {
      return (await opened).exposed.get(port) ?? null;
    } catch {
      return null;
    }
  };
  return {
    where: 'app',
    // A fresh namespace per start: nothing in it listens before the server does.
    listening: async (port) => {
      const outside = await exposedPort(port);
      return outside !== null && (await probeExposed(outside));
    },
    async waitListening(port, timeoutMs, done) {
      const state = { ended: false };
      void done.then(() => {
        state.ended = true;
      });
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && !state.ended) {
        const outside = await exposedPort(port);
        if (outside === null && opened === null) return false;
        if (outside !== null && (await probeExposed(outside))) return true;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return false;
    },
    start(_key, argv, port, capSeconds): RunningProcess {
      const [command = '', ...args] = argv;
      const start = openStreamSandbox({
        tool: sandbox.tool,
        command,
        args,
        cwd: sandbox.folder,
        env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: '/tmp', PORT: String(port) },
        writable: [sandbox.folder],
        readable: [],
        hidden: sandbox.hidden,
        files: [],
        loopback: [],
        egress: [],
        expose: [port],
        stdio: 'ignore',
        // The backstop past the caller's own timer (SIGTERM; the namespace goes with bubblewrap).
        timeout: capSeconds * 1000,
      });
      opened = start;
      const done: Promise<null> = start.then(
        ({ child }) =>
          new Promise<null>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              resolve(null);
              return;
            }
            child.once('exit', () => {
              resolve(null);
            });
            child.once('error', () => {
              resolve(null);
            });
          }),
        () => null,
      );
      exited = done.then(() => undefined);
      return {
        done,
        async stop() {
          const running = await start.catch(() => null);
          if (running === null) return;
          const { child } = running;
          if (child.exitCode !== null || child.signalCode !== null) return;
          child.kill('SIGTERM');
          const finished = await Promise.race([
            done.then(() => true),
            new Promise<boolean>((resolve) =>
              setTimeout(() => {
                resolve(false);
              }, LOCAL_STOP_GRACE_MS),
            ),
          ]);
          if (!finished) child.kill('SIGKILL');
          await done;
        },
      };
    },
    async connect(port) {
      const outside = await exposedPort(port);
      if (outside === null) throw new Error('The game server is not running.');
      return openLoopback(outside);
    },
    async release() {
      await exited;
      // The exposed listener closes when the namespace's relay ends (../sandboxes/local-stream.ts): wait until the
      // port refuses, so "stopped" means the port is free.
      const running = await opened?.catch(() => null);
      opened = null;
      for (const outside of running?.exposed.values() ?? []) {
        const deadline = Date.now() + LOCAL_STOP_GRACE_MS;
        while (Date.now() < deadline) {
          const answered = await openLoopback(outside).then(
            (socket) => {
              socket.destroy();
              return true;
            },
            () => false,
          );
          if (!answered) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
    },
  };
}
