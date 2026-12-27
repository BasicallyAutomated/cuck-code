/**
 * verify-self-upgrade's worker: a machine's tool-host worker side (packages/tool-host/src/wire/worker-side.ts) over
 * a node tool host, listening on loopback TCP for the engine's link (./frame-socket.ts). It runs on the machine, not
 * in the engine's container, so an upgrade of the engine leaves it, its sessions and its background processes
 * running: the new engine reattaches by session and process id.
 *
 *   node self-upgrade-worker.ts <port> <root>     prints READY once it listens
 */
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/index.ts';
import { frameSocket } from './frame-socket.ts';

const [portText = '0', root = '/tmp/self-upgrade-worker'] = process.argv.slice(2);
mkdirSync(root, { recursive: true });
const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} [worker] ${line}\n`);
};

const side = await WorkerSide.start({
  journal: memoryJournal(),
  // Every session gets the same folder: the job's root. Bypass is the verify's own throwaway folder.
  createHost: (open) =>
    createNodeToolHost({
      root,
      git: false,
      enforce: false,
      permissions: { mode: open.permissionMode, allowBypass: true },
    }),
  onSession: (event) => {
    log(`session ${event.s} ${event.open ? 'open' : 'closed'}`);
  },
});

let connections = 0;
const server = createServer((socket) => {
  connections += 1;
  log(`engine connected (connection ${String(connections)})`);
  side.attach(frameSocket(socket));
  socket.on('close', () => {
    log(`engine connection ${String(connections)} closed`);
  });
});
server.listen(Number(portText), '127.0.0.1', () => {
  process.stdout.write('READY\n');
});
process.on('SIGTERM', () => {
  server.close();
  process.exit(0);
});
