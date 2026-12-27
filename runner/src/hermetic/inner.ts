/**
 * The inside of a hermetic run (A3.29): `node inner.ts <spec.json> <command, base64> [args…]`, started by ./run.ts
 * either inside the namespace (./isolation.ts) or directly. It
 *
 *  1. opens a relay on loopback that pipes each connection into the run's egress proxy socket (in a namespace,
 *     that socket is the ONLY way out; the proxy decides every host against the run's declared list);
 *  2. runs the command in a shell with the run's environment (./env.ts) and the relay as HTTP(S)_PROXY, the
 *     extra arguments quoted onto it (a targeted run's test files);
 *  3. exits with the command's code, forwarding SIGINT and SIGTERM.
 *
 * It carries no guard itself (it is not a test), and runs on Node's built-ins only.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo } from 'node:net';
import { withProxy } from './env.ts';

interface InnerSpec {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** The proxy's Unix socket, or null (no proxy here: Windows). */
  readonly socket: string | null;
}

const quote = (arg: string): string =>
  process.platform === 'win32' ? `"${arg.replace(/"/g, '""')}"` : `'${arg.replace(/'/g, `'\\''`)}'`;

async function relay(socket: string): Promise<{ readonly address: string; close(): void }> {
  const server = createServer((client) => {
    const upstream = connect(socket);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { address: `127.0.0.1:${String(port)}`, close: () => server.close() };
}

async function main(): Promise<number> {
  const [specPath, encoded, ...extra] = process.argv.slice(2);
  if (specPath === undefined || encoded === undefined) return 2;
  const spec = JSON.parse(await readFile(specPath, 'utf8')) as InnerSpec;
  const command = [Buffer.from(encoded, 'base64').toString('utf8'), ...extra.map(quote)].join(' ');
  const proxy = spec.socket === null ? null : await relay(spec.socket);
  const env = withProxy(spec.env, proxy?.address ?? null);
  const shell = process.platform === 'win32' ? (env['ComSpec'] ?? 'cmd.exe') : '/bin/sh';
  const argv = process.platform === 'win32' ? ['/d', '/s', '/c', `"${command}"`] : ['-c', command];
  const child = spawn(shell, argv, { cwd: spec.cwd, env, stdio: 'inherit', windowsVerbatimArguments: true });
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => {
      child.kill(signal);
    });
  const code = await new Promise<number>((resolve) => {
    child.on('error', () => {
      resolve(127);
    });
    child.on('exit', (exitCode, signal) => {
      resolve(exitCode ?? (signal === null ? 1 : 128));
    });
  });
  proxy?.close();
  return code;
}

process.exit(await main());
