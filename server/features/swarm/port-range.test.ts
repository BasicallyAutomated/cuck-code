/**
 * L.23 (Intake cc213): a port forward naming a port the worker will not take (below 1024, above 65535, not an integer)
 * is refused on the hub's side, before `port.open` is sent, so one bad request never drops the link.
 *
 * The worker's frame check (packages/tool-host/src/protocol/validate-worker.ts) takes only PORT_MIN..PORT_MAX, and a
 * frame it cannot parse fails its WHOLE connection (`protocol_error`): every session on that link, a swarm peer's
 * included, goes with it. The refusal lives in `WorkerLink.openPort` (so `openLeasePort`, the page proxy and a swarm
 * peer's forwards all get it) and again in `openLeasePort` before it looks at the lease.
 *
 * Control: the same request with the hub's range check removed (the old code). The worker is then sent the frame,
 * calls it a protocol error and closes the connection, and the neighbour session's next call fails: the drop this
 * test exists to rule out.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { FRAMES_ADDED_IN_1_3, type PeerProtocol } from '../../../packages/tool-host/src/protocol/negotiate.ts';
import { PORT_MAX, PORT_MIN } from '../../../packages/tool-host/src/protocol/worker-frames.ts';
import {
  memoryJournal,
  WorkerLink,
  WorkerSide,
  workerSocketPair,
} from '../../../packages/tool-host/src/wire/worker.ts';
import { forwardPortRefusal } from '../../../packages/tool-host/src/wire/worker-ports.ts';
import { until } from '../machines/fixture.ts';

const ALL: PeerProtocol = { protocol: '1.3', frames: [...FRAMES_ADDED_IN_1_3] };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A hub link and a worker side on one socket pair, with two sessions open and a port handler that counts its asks. */
async function pair() {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-swarm-port-range-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  let asked = 0;
  const protocolErrors: string[] = [];
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    onPort: (order, _open, events) => {
      asked += 1;
      // Never reached for a refused port; a real one connects to this machine's loopback.
      return new Promise((resolve, reject) => {
        const socket = net.connect(order.port, '127.0.0.1');
        socket.once('connect', () => {
          resolve({
            write: (bytes) =>
              new Promise<void>((done) =>
                socket.write(bytes, () => {
                  done();
                }),
              ),
            close: () => socket.destroy(),
          });
        });
        socket.on('error', (error: NodeJS.ErrnoException) => {
          reject(new Error(error.code ?? 'error'));
          events.end(error.code ?? 'error');
        });
      });
    },
    onProtocolError: (message) => protocolErrors.push(message),
  });
  const link = new WorkerLink({ maxFrameBytes: 4096 });
  const [hubEnd, workerEnd] = workerSocketPair();
  let socketClosed = false;
  hubEnd.onClose(() => {
    socketClosed = true;
  });
  link.attach(hubEnd, ALL);
  side.attach(workerEnd);
  const session = await link.openSession('s1', root, 'plan');
  const neighbour = await link.openSession('n1', root, 'plan');
  cleanups.push(async () => {
    session.close();
    neighbour.close();
    await side.close();
    link.close();
  });
  return {
    link,
    neighbour,
    asked: () => asked,
    protocolErrors,
    socketClosed: () => socketClosed,
  };
}

const BAD_PORTS = [0, 22, 80, 443, PORT_MIN - 1, PORT_MAX + 1, 8080.5, Number.NaN, -1];

describe('a port forward below 1024 is refused before it is sent (L.23)', () => {
  it('names the range for every port the worker would not take, and allows the ones it would', () => {
    for (const port of BAD_PORTS) expect(forwardPortRefusal(port)).toMatch(/cannot be forwarded: only ports 1024 to/);
    for (const port of [PORT_MIN, 3000, 8080, PORT_MAX]) expect(forwardPortRefusal(port)).toBeNull();
  });

  it('WorkerLink.openPort refuses it, the worker is never asked, and the link and its sessions stay', async () => {
    const { link, neighbour, asked, protocolErrors, socketClosed } = await pair();
    for (const port of BAD_PORTS) {
      const opened = link.openPort('s1', port);
      expect(opened.port).toBeNull();
      expect(opened.refused).toMatch(/cannot be forwarded/);
    }
    expect(link.openPorts).toBe(0);
    // Give a frame, had one been sent, time to arrive and fail the connection.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(asked()).toBe(0);
    expect(protocolErrors).toEqual([]);
    expect(socketClosed()).toBe(false);
    expect(link.connected).toBe(true);
    const read = await neighbour.call({ id: 'after', tool: 'fs.list', input: { path: '.' } });
    expect(read.ok).toBe(true);
  });

  it('control: with the hub’s range check removed (the old code), the worker drops the whole link', async () => {
    const original = Object.getOwnPropertyDescriptor(WorkerLink.prototype, 'portRangeRefusal');
    if (original === undefined) throw new Error('no portRangeRefusal on WorkerLink');
    Object.defineProperty(WorkerLink.prototype, 'portRangeRefusal', { ...original, value: () => null });
    try {
      const { link, neighbour, asked, protocolErrors, socketClosed } = await pair();
      const opened = link.openPort('s1', 80);
      // The old code sent it: the hub thought it had a forward.
      expect(opened.port).not.toBeNull();
      await until(() => protocolErrors.length > 0, 'the worker to call the frame a protocol error');
      await until(socketClosed, 'the worker to close the connection');
      expect(asked()).toBe(0);
      expect(link.connected).toBe(false);
      // The neighbour session, which asked for nothing, lost its link too.
      const read = await Promise.race([
        neighbour.call({ id: 'after', tool: 'fs.list', input: { path: '.' } }),
        new Promise<{ ok: 'timed-out' }>((resolve) =>
          setTimeout(() => {
            resolve({ ok: 'timed-out' });
          }, 1_000),
        ),
      ]);
      expect(read.ok).not.toBe(true);
    } finally {
      Object.defineProperty(WorkerLink.prototype, 'portRangeRefusal', original);
    }
  });
});
