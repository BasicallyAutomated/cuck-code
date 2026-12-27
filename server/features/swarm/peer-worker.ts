/**
 * What a paired peer's sessions may do on THIS machine beyond tool calls (L.23): sync and collect, lanes, port
 * forwards, terminals and screenshots, served as `cuck worker run` serves them to its hub (packages/cli/src/worker),
 * with THIS machine's ceiling for the peer read again at every request, never the peer's say:
 *
 *   level    sessions                           terminals  port forwards                       screenshots
 *   none     none                               —          —                                   —
 *   sandbox  sandboxed only                     no         no                                  no
 *   direct   + direct (prompts kept, no bypass) yes        its sandbox, or this machine's      no
 *                                                          loopback (the wire's 1024–65535)
 *   full     + bypass permissions               yes        the same                            yes
 *
 * Sync, collect and lanes follow the session (git where its commands run: in its container for a sandboxed one).
 * Their bytes never cross the swarm socket: the peer said where its own worker gateway serves and which
 * certificate it presents (`swarm.hello`, signed in with its device key), and the transfer is fetched from there
 * over HTTPS, pinned to that certificate; each transfer's own token decides there (../machines/gateway.ts).
 *
 * A direct terminal or command gets the peer environment (./peers.ts `peerEnv`): nothing of this app's own.
 */
import { connect, type Socket } from 'node:net';
import { realpath } from 'node:fs/promises';
import { laneHandler } from '../../../packages/cli/src/worker/lanes.ts';
import { pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { screenHandler } from '../../../packages/cli/src/worker/screen.ts';
import { transferHandler } from '../../../packages/cli/src/worker/sync.ts';
import { terminalHandler } from '../../../packages/cli/src/worker/terminals.ts';
import { PROJECT_DIR } from '../../../packages/cli/src/brand.ts';
import { sessionLimits, type SessionOpenMessage } from '../../../packages/tool-host/src/protocol/worker.ts';
import {
  PORT_FRAMES,
  TTY_FRAMES,
  type WorkerFrame13Type,
} from '../../../packages/tool-host/src/protocol/worker-frames.ts';
import type { WorkerSideOptions } from '../../../packages/tool-host/src/wire/worker-side.ts';
import type { PortConnection, PortEvents } from '../../../packages/tool-host/src/wire/worker-ports.ts';
import type { WorkerSandboxes } from '../../../runner/src/worker-mode/index.ts';
import { rank, type EffectiveLevel } from '../machines/rules.ts';

/** What every peer is told this machine serves (each request is still decided by the ceiling at that moment). */
export const PEER_FRAMES: readonly WorkerFrame13Type[] = [
  'lane.clone',
  'lane.push',
  'screen.capture',
  ...PORT_FRAMES,
  ...TTY_FRAMES,
];

/** Where the peer's own worker gateway serves, as its hello said: its transfers are fetched from there. */
export interface PeerGateway {
  readonly url: string;
  /** `sha256` hex of its certificate, as `normalizePin` makes it. */
  readonly pin: string;
}

export interface PeerWorkerOptions {
  /** This machine's ceiling for the peer now (read at every request). */
  readonly ceiling: () => Promise<EffectiveLevel>;
  /** The peer's gateway (null: it said none, so nothing is synced). */
  readonly gateway: () => PeerGateway | null;
  readonly roots: readonly string[];
  readonly sandboxes: WorkerSandboxes | null;
  /** The peer environment (./peers.ts `peerEnv`). */
  readonly env: Readonly<Record<string, string>>;
  readonly name: string;
}

export class PeerRefused extends Error {
  override readonly name = 'PeerRefused';
}

/** Whether the ceiling lets a peer open a terminal or a port forward (Direct and up; never at Sandbox). */
export const reachesMachine = (ceiling: EffectiveLevel): boolean => rank(ceiling) >= rank('direct');

/** A forward to `port` on this machine's loopback, as the worker wire's PortConnection. */
export function loopbackPort(port: number, events: PortEvents): Promise<PortConnection> {
  return new Promise((resolve, reject) => {
    const socket: Socket = connect({ host: '127.0.0.1', port });
    let opened = false;
    let ended = false;
    const end = (error: string | null): void => {
      if (ended) return;
      ended = true;
      events.end(error);
    };
    socket.once('connect', () => {
      opened = true;
      resolve({
        write: (bytes) =>
          new Promise<void>((done, fail) => {
            socket.write(bytes, (error) => {
              if (error === null || error === undefined) done();
              else fail(error);
            });
          }),
        close: () => {
          ended = true;
          socket.destroy();
        },
      });
    });
    socket.on('data', (chunk: Buffer) => {
      events.data(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    });
    socket.once('error', (error) => {
      if (!opened) reject(new PeerRefused(`nothing answers on port ${String(port)} here (${error.message})`));
      else end(error.message);
    });
    socket.once('close', () => {
      if (opened) end(null);
    });
  });
}

/** The WorkerSide handlers one peer's sessions get here (everything but the host, which ./peers.ts makes). */
export function peerHandlers(options: PeerWorkerOptions): Omit<WorkerSideOptions, 'journal' | 'createHost'> {
  const { roots, sandboxes, env, name } = options;
  const terminal = terminalHandler(sandboxes, env);
  const level = async (open: SessionOpenMessage): Promise<EffectiveLevel> => {
    const ceiling = await options.ceiling();
    // A session the ceiling no longer allows is ended when it is lowered; this holds in between.
    if (ceiling === 'none' || (open.placement !== 'sandbox' && !reachesMachine(ceiling)))
      throw new PeerRefused(`This machine lets ${name} use it up to ${ceiling}; ask the person here.`);
    return ceiling;
  };
  const deps = () => {
    const gateway = options.gateway();
    if (gateway === null) throw new PeerRefused(`${name} said no gateway to fetch from: turn Accept workers on there.`);
    return { roots, hubUrl: gateway.url, env, sandboxes, dataFolder: PROJECT_DIR, fetch: pinnedFetch(gateway.pin) };
  };
  return {
    onTransfer: async (order, open) => {
      await level(open);
      return transferHandler(deps())(order, open);
    },
    onLane: async (order, open) => {
      await level(open);
      return laneHandler(deps())(order, open);
    },
    onScreen: async (order, open) => {
      const ceiling = await level(open);
      return screenHandler({ allow: ceiling === 'full', env })(order);
    },
    onTerminal: async (order, open, events) => {
      const ceiling = await level(open);
      if (!reachesMachine(ceiling))
        throw new PeerRefused(`A terminal needs Direct: this machine lets ${name} use it up to ${ceiling}.`);
      return terminal(order, open, events);
    },
    onPort: async (order, open, events) => {
      const ceiling = await level(open);
      if (!reachesMachine(ceiling))
        throw new PeerRefused(`A port forward needs Direct: this machine lets ${name} use it up to ${ceiling}.`);
      if (open.placement === 'sandbox') {
        // A sandboxed session: its own container only, through the runner's bridge (network none kept).
        const openPort = sandboxes?.openPort?.bind(sandboxes);
        if (sandboxes === null || openPort === undefined)
          throw new PeerRefused('this machine’s runner opens no port forwards');
        const limits = sessionLimits(open);
        const profile =
          limits === null || limits === 'invalid' ? undefined : (sandboxes.profileWithin(limits) ?? undefined);
        return openPort(await sandboxes.ensure(await realpath(open.root), open.s, profile), order.port, events);
      }
      // A Direct session's port is this machine's own loopback (the wire already holds it to 1024–65535).
      return loopbackPort(order.port, events);
    },
  };
}
