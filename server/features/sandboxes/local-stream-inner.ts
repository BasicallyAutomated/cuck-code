/**
 * The relay that runs INSIDE a streaming sandbox (./local-stream.ts), as plain JavaScript run by this Node: it opens the
 * namespace-side ends of the relays, then runs the command with the namespace's stdio and exits as it does.
 *
 *  - each `forwards` entry: a listener on the namespace's 127.0.0.1 at `port`, each connection spliced onto `socket`
 *    (a Unix socket whose other end, outside, reaches one port of the machine, or the egress proxy);
 *  - each `exposes` entry: a listener on `socket`, each connection spliced onto the namespace's 127.0.0.1 `port`.
 */
export const INNER_RELAY = String.raw`
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { constants } from 'node:os';

const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const splice = (a, b) => {
  a.pipe(b);
  b.pipe(a);
  const close = () => { a.destroy(); b.destroy(); };
  for (const s of [a, b]) { s.on('error', close); s.on('close', close); }
};
const listen = (server, ...where) =>
  new Promise((resolve, reject) => { server.once('error', reject); server.listen(...where, resolve); });
for (const f of config.forwards) await listen(createServer((c) => splice(c, connect(f.socket))), f.port, '127.0.0.1');
for (const x of config.exposes) await listen(createServer((c) => splice(c, connect(x.port, '127.0.0.1'))), x.socket);
const child = spawn(config.command, config.args, { stdio: 'inherit' });
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('error', (error) => {
  process.stderr.write('cannot start ' + config.command + ': ' + error.message + '\n');
  process.exit(127);
});
child.on('exit', (code, signal) => process.exit(code ?? 128 + (signal === null ? 0 : constants.signals[signal] ?? 0)));
`;
