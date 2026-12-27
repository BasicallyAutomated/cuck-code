/**
 * A live preview in local mode (L.7, A2c.3): with no sandbox runner configured (CODE_RUNNER_ID unset: the desktop app
 * and the CLI on the person's own machine), the project's dev server runs on THIS machine, in the project's folder,
 * and the preview proxies to it on loopback. The page still opens at its own opaque origin through a capability URL
 * signed with the app secret (./capability.ts, ../../core/secrets/app-keys.ts), exactly as from a sandbox; only where
 * the bytes come from differs.
 *
 *   LOCAL_TARGET        the target every local live preview uses (no runner, no sandbox id)
 *   openLoopback        a socket to 127.0.0.1:<port> (what the proxy reads and writes)
 *   loopbackListening   whether something answers there
 *   startLocalProcess   the dev server command, started in the project folder with PORT set; stopped with its group
 *
 * The dev server is the person's own process on their own machine (like a terminal they opened): it is not wrapped
 * in the agent's command sandbox, which has no network a browser could reach.
 */
import { spawn } from 'node:child_process';
import { connect, type Socket } from 'node:net';
import type { AppServices } from '../../core/module.ts';
import type { RunningProcess } from './processes.ts';

export const LOCAL_RUNNER = 'local';
export const LOCAL_TARGET = { runnerId: LOCAL_RUNNER, sandboxId: '' } as const;

const STOP_GRACE_MS = 3_000;

/** Whether this app's live previews run on this machine (no runner configured). */
export const localLive = (app: AppServices): boolean =>
  app.config.CODE_RUNNER_ID === undefined && app.config.FLEET_HUB_RUNNER_ID === undefined;

/** A connected socket to the dev server on loopback (rejects when nothing listens there). */
export function openLoopback(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.removeListener('error', reject);
      resolve(socket);
    });
    socket.once('error', reject);
  });
}

export async function loopbackListening(port: number): Promise<boolean> {
  try {
    (await openLoopback(port)).destroy();
    return true;
  } catch {
    return false;
  }
}

/** Waits until the port answers, `timeoutMs` passes, or the process ends. */
export async function waitLoopback(port: number, timeoutMs: number, done: Promise<unknown>): Promise<boolean> {
  const state = { exited: false };
  void done.then(() => {
    state.exited = true;
  });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !state.exited) {
    if (await loopbackListening(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

/** Starts `argv` in `cwd` with PORT set, its own process group (so a stop ends what it started too). */
export function startLocalProcess(
  cwd: string,
  argv: readonly string[],
  port: number,
  capSeconds: number,
): RunningProcess {
  const [command = '', ...args] = argv;
  const child = spawn(command, args, {
    cwd,
    env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? cwd, PORT: String(port) },
    stdio: 'ignore',
    detached: process.platform !== 'win32',
  });
  let ended = false;
  const done = new Promise<null>((resolve) => {
    child.once('exit', () => {
      ended = true;
      resolve(null);
    });
    child.once('error', () => {
      ended = true;
      resolve(null);
    });
  });
  const signal = (name: NodeJS.Signals): void => {
    if (ended || child.pid === undefined) return;
    try {
      if (process.platform === 'win32') child.kill(name);
      else process.kill(-child.pid, name);
    } catch {
      // Gone meanwhile.
    }
  };
  const backstop = setTimeout(() => {
    signal('SIGKILL');
  }, capSeconds * 1000);
  backstop.unref();
  void done.then(() => {
    clearTimeout(backstop);
  });
  return {
    done,
    async stop() {
      if (ended) return;
      signal('SIGTERM');
      const finished = await Promise.race([
        done.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => {
            resolve(false);
          }, STOP_GRACE_MS),
        ),
      ]);
      if (!finished) signal('SIGKILL');
    },
  };
}
