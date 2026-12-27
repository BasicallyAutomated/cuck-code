/**
 * Port forwards on the worker wire (protocol 1.3 `port.open` / `port.data` / `port.end`, A2c.4), between the hub's
 * `WorkerLink` and the Node worker side, with the port a real TCP server on this machine's loopback (on a worker it is
 * the sandbox's loopback, reached through the runner's bridge: packages/cli/src/worker/ports.ts). The bytes arrive
 * whole and in order both ways while a neighbour session's calls keep flowing; a port nothing listens on ends with
 * the reason; an end from either side, the session's end and the connection's drop each close the forward on BOTH
 * sides; and a worker that does not announce the frames is never sent one (with the check removed, it is: the
 * mutant, run here, so the test is shown to catch it). The end-to-end proof (a game server in a sandbox on the
 * disposable VM, behind a page's /ws) is server/features/previews/verify-mp-worker.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import { FRAMES_ADDED_IN_1_3, type PeerProtocol } from '../src/protocol/negotiate.ts';
import { PORT_DATA_MAX } from '../src/protocol/worker-frames.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../src/wire/worker.ts';
import type { PortConnection, PortEvents } from '../src/wire/worker-ports.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const ALL: PeerProtocol = { protocol: '1.3', frames: [...FRAMES_ADDED_IN_1_3] };

/** A loopback TCP server answering every byte upper-cased (a stand-in for the game server in the sandbox). */
async function upperServer(): Promise<{ port: number; sockets: net.Socket[] }> {
  const sockets: net.Socket[] = [];
  const server = net.createServer((socket) => {
    sockets.push(socket);
    socket.on('data', (chunk: Buffer) => socket.write(Buffer.from(chunk.toString('latin1').toUpperCase(), 'latin1')));
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  );
  return { port: (server.address() as net.AddressInfo).port, sockets };
}

/** The worker's port handler over a real TCP connection (what the CLI does over the runner's bridge). */
function tcpPort(port: number, events: PortEvents): Promise<PortConnection> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let open = false;
    socket.once('connect', () => {
      open = true;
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
    socket.on('data', (chunk: Buffer) => {
      events.data(new Uint8Array(chunk));
    });
    socket.on('error', (error: NodeJS.ErrnoException) => {
      if (!open) reject(new Error(`cc-forward: ${error.code ?? 'error'}`));
      else events.end(error.code ?? 'error');
    });
    socket.on('close', () => {
      if (open) events.end(null);
    });
  });
}

async function pair(peer: PeerProtocol = ALL) {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-ports-wire-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  let asked = 0;
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    onPort: (order, _open, events) => {
      asked += 1;
      return tcpPort(order.port, events);
    },
  });
  const link = new WorkerLink({ maxFrameBytes: 4096 });
  const sockets = workerSocketPair();
  const [hubEnd, workerEnd] = sockets;
  link.attach(hubEnd, peer);
  side.attach(workerEnd);
  const session = await link.openSession('s1', root, 'plan');
  const neighbour = await link.openSession('n1', root, 'plan');
  cleanups.push(async () => {
    session.close();
    neighbour.close();
    await side.close();
    link.close();
  });
  return { link, side, session, neighbour, sever: sockets.sever, asked: () => asked };
}

const until = async (condition: () => boolean, what: string, ms = 5_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe('protocol 1.3 port forwards on the worker wire', () => {
  it('carries bytes whole and in order both ways, while a neighbour session’s calls keep flowing', async () => {
    const { port } = await upperServer();
    const { link, neighbour, side } = await pair();
    const opened = link.openPort('s1', port);
    if (opened.port === null) throw new Error(opened.refused);
    const forward = opened.port;
    const got: Uint8Array[] = [];
    forward.onData((bytes) => got.push(bytes));
    // Several frames' worth (PORT_DATA_MAX each, then 4 KiB socket frames under them) of a pattern that shows order.
    const sent = new Uint8Array(PORT_DATA_MAX * 5 + 123).map((_, i) => 97 + (i % 26));
    const [, read] = await Promise.all([
      forward.write(sent),
      neighbour.call({ id: 'r', tool: 'fs.list', input: { path: '.' } }),
    ]);
    expect(read.ok).toBe(true);
    await until(() => got.reduce((n, bytes) => n + bytes.length, 0) >= sent.length, 'the answer');
    const answer = new Uint8Array(sent.length);
    let at = 0;
    for (const bytes of got) {
      answer.set(bytes, at);
      at += bytes.length;
    }
    expect(Buffer.from(answer).toString('latin1')).toBe(Buffer.from(sent).toString('latin1').toUpperCase());
    expect(side.openPorts).toBe(1);
    forward.end();
    await until(() => side.openPorts === 0, 'the worker to close its side');
    expect(link.openPorts).toBe(0);
  });

  it('a port nothing listens on ends with the reason', async () => {
    const closed = net.createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) =>
      closed.close(() => {
        resolve();
      }),
    );
    const { link, side } = await pair();
    const opened = link.openPort('s1', port);
    if (opened.port === null) throw new Error(opened.refused);
    const ended = await new Promise<string | null>((resolve) => {
      opened.port.onEnd(resolve);
    });
    expect(ended).toMatch(/ECONNREFUSED/);
    expect(side.openPorts).toBe(0);
    expect(link.openPorts).toBe(0);
  });

  it('the port closing, the session ending and the connection dropping each end the forward on both sides', async () => {
    const server = await upperServer();
    const { link, side, session, sever } = await pair();
    // The port closes (the game server stops): the hub hears a clean end.
    const one = link.openPort('s1', server.port).port;
    if (one === null) throw new Error('refused');
    await one.write(new TextEncoder().encode('x'));
    await until(() => server.sockets.length === 1, 'the connection');
    const cleanEnd = new Promise<string | null>((resolve) => {
      one.onEnd(resolve);
    });
    server.sockets[0]?.destroy();
    expect(await cleanEnd).toBeNull();
    await until(() => side.openPorts === 0, 'the worker to forget it');

    // The session ends: its forwards end on the hub (with why) and close on the worker (the server sees it).
    const two = link.openPort('s1', server.port).port;
    if (two === null) throw new Error('refused');
    await two.write(new TextEncoder().encode('y'));
    await until(() => server.sockets.length === 2, 'the second connection');
    const sessionEnd = new Promise<string | null>((resolve) => {
      two.onEnd(resolve);
    });
    session.end('done');
    expect(await sessionEnd).toBe('the session ended');
    await until(() => server.sockets[1]?.destroyed === true || server.sockets[1]?.readableEnded === true, 'the close');
    await until(() => side.openPorts === 0, 'the worker side to be empty');

    // The connection drops: nothing is carried across a reconnect.
    const root = await mkdtemp(path.join(tmpdir(), 'cc-ports-wire-2-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    await link.openSession('s2', root, 'plan');
    const three = link.openPort('s2', server.port).port;
    if (three === null) throw new Error('refused');
    await three.write(new TextEncoder().encode('z'));
    await until(() => server.sockets.length === 3, 'the third connection');
    const dropped = new Promise<string | null>((resolve) => {
      three.onEnd(resolve);
    });
    sever();
    expect(await dropped).toBe('the worker disconnected');
    await until(() => side.openPorts === 0, 'the worker to close it');
    await until(() => server.sockets[2]?.destroyed === true || server.sockets[2]?.readableEnded === true, 'the close');
    expect(link.openPorts).toBe(0);
  });

  it('a worker that does not announce the port frames is never sent one (and the check is what stops it)', async () => {
    const { port } = await upperServer();
    const quiet = await pair({ protocol: '1.3', frames: ['lane.clone', 'lane.push', 'screen.capture'] });
    expect(quiet.link.openPort('s1', port)).toMatchObject({
      port: null,
      refused: 'the peer does not announce port.open',
    });
    const old = await pair({ protocol: '1.2' });
    expect(old.link.openPort('s1', port).refused).toMatch(/needs protocol 1\.3/);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(quiet.asked() + old.asked()).toBe(0);

    // The mutant: the hub skips the check. The same quiet worker is then sent port.open (and serves it, since this
    // stand-in handler would), which the assertion above would have caught.
    const original = Object.getOwnPropertyDescriptor(WorkerLink.prototype, 'portRefusal');
    if (original === undefined) throw new Error('no portRefusal');
    Object.defineProperty(WorkerLink.prototype, 'portRefusal', { ...original, value: () => null });
    try {
      const mutant = await pair({ protocol: '1.3', frames: ['lane.clone'] });
      expect(mutant.link.openPort('s1', port).port).not.toBeNull();
      await until(() => mutant.asked() === 1, 'the unannounced frame to reach the worker');
    } finally {
      Object.defineProperty(WorkerLink.prototype, 'portRefusal', original);
    }
  });

  it('a worker without a port handler answers every port.open with an end, never a forward', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'cc-ports-wire-3-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    });
    const link = new WorkerLink();
    const [hubEnd, workerEnd] = workerSocketPair();
    link.attach(hubEnd, ALL);
    side.attach(workerEnd);
    await link.openSession('s1', root, 'plan');
    cleanups.push(async () => {
      await side.close();
      link.close();
    });
    const opened = link.openPort('s1', 9100).port;
    if (opened === null) throw new Error('refused');
    expect(
      await new Promise<string | null>((resolve) => {
        opened.onEnd(resolve);
      }),
    ).toBe('this worker opens no port forwards');
    expect(side.openPorts).toBe(0);
  });
});
