/**
 * At the engine's stop, a connection that never sent a byte is closed with the idle ones. Node's `server.close()`
 * closes keep-alive connections waiting between requests, but counts one that has not sent anything yet as busy (its
 * first request may still be on its way) and waits for it until the headers timeout (60 s). A fetch pool opens such
 * connections on its own: after a stopped reply's socket closed, the CLI's opened a fresh one to the engine running
 * in its own process, never used it, and that engine's stop waited past SHUTDOWN_GRACE_MS and exited 1 instead of
 * the 130 of a Ctrl+C (packages/cli/test/pty.test.ts). A request in flight, or one partly sent, is left to finish.
 */
import type { Socket } from 'node:net';
import type { FastifyInstance } from 'fastify';

export function closeUnusedConnectionsOnClose(app: FastifyInstance): void {
  const open = new Set<Socket>();
  app.server.on('connection', (socket: Socket) => {
    open.add(socket);
    socket.once('close', () => open.delete(socket));
  });
  // Before `server.close()` (fastify runs preClose hooks right before it): no new connection comes after it.
  app.addHook('preClose', (done) => {
    for (const socket of open) if (socket.bytesRead === 0) socket.destroy();
    done();
  });
}
