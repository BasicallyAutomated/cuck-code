/**
 * A connection that never sent a byte does not hold the engine's shutdown (./unused-connections.ts). Node's
 * `server.close()` closes keep-alive connections that are idle between requests, but one a client opened and never
 * used counts as busy (it might still be sending its first request) and is waited for until the headers timeout. The
 * CLI's in-process engine met one after Ctrl+C: the stopped reply's socket closed, the CLI's own fetch pool opened a
 * fresh one to the engine it never used, and the engine's stop waited past SHUTDOWN_GRACE_MS and exited 1, not 130
 * (packages/cli/test/pty.test.ts). A request in flight at the stop still gets its answer.
 */
import { connect, type Socket } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { closeUnusedConnectionsOnClose } from './unused-connections.ts';

const CLOSE_WITHIN_MS = 2_000;

/** Resolves true when `closing` settles within `ms`, false when it is still waiting then. */
async function settlesWithin(closing: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, ms);
  });
  try {
    return await Promise.race([closing.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A connection to `port` that sends nothing, once the server has taken it. */
async function silentConnection(port: number, accepted: Promise<unknown>): Promise<Socket> {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  await new Promise<void>((resolve) => socket.once('connect', resolve));
  await accepted;
  return socket;
}

const portOf = (address: string | null | { port: number }): number =>
  typeof address === 'object' && address !== null ? address.port : 0;

const sockets: Socket[] = [];
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy();
});

describe('a connection that never sent a byte does not hold the shutdown', () => {
  it('a server closes at once with one open', async () => {
    const app = Fastify();
    closeUnusedConnectionsOnClose(app);
    app.get('/', () => 'ok');
    await app.listen({ host: '127.0.0.1', port: 0 });
    const accepted = new Promise((resolve) => app.server.once('connection', resolve));
    sockets.push(await silentConnection(portOf(app.server.address()), accepted));
    expect(await settlesWithin(app.close(), CLOSE_WITHIN_MS)).toBe(true);
  });

  it('a request in flight at the stop still gets its answer', async () => {
    const app = Fastify();
    closeUnusedConnectionsOnClose(app);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrived = (): void => undefined;
    const inHandler = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    app.get('/slow', async () => {
      arrived();
      await held;
      return 'answered';
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const answer = fetch(`http://127.0.0.1:${String(portOf(app.server.address()))}/slow`).then((response) =>
      response.text(),
    );
    await inHandler;
    const closing = app.close();
    release();
    expect(await answer).toBe('answered');
    expect(await settlesWithin(closing, CLOSE_WITHIN_MS)).toBe(true);
  });

  describe('the engine (buildApp)', () => {
    let server: TestServer | undefined;
    afterEach(async () => {
      for (const socket of sockets.splice(0)) socket.destroy();
      await server?.close().catch(() => undefined);
      server = undefined;
    });

    it('stops at once while a client holds a connection it never used', async () => {
      server = await testServer({}, []);
      const { app } = server.built;
      await app.listen({ host: '127.0.0.1', port: 0 });
      const accepted = new Promise((resolve) => app.server.once('connection', resolve));
      sockets.push(await silentConnection(portOf(app.server.address()), accepted));
      expect(await settlesWithin(app.close(), CLOSE_WITHIN_MS)).toBe(true);
    });
  });
});
