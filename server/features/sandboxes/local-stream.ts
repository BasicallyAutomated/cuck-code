/**
 * A STREAMING exec into this machine's local sandbox (L.23: a peer's engine at Sandbox): one long-lived program under
 * bubblewrap whose stdin, stdout and stderr stay open as pipes, beside the buffered commands of
 * ../sessions/local-sandbox.ts. Linux only; elsewhere there is none (../engines/confined.ts says so by name).
 *
 * The namespace:
 *  - its own network (`--unshare-net`): nothing on the machine's loopback and nothing outside is reachable, except
 *      - `loopback` ports: a listener on the namespace's 127.0.0.1 at the SAME port number, relayed over a Unix socket to
 *        that one port on the machine's 127.0.0.1 (the engine's permission bridge), and
 *      - `egress`: an HTTP CONNECT proxy (`HTTPS_PROXY` inside) that opens a tunnel only to the listed host:ports (the
 *        engine's provider) and answers 403 to anything else;
 *  - its own processes (`--unshare-pid`, `--proc`): the machine's processes, and their environments, are not visible;
 *  - the filesystem read-only, with `hidden` folders replaced by empty read-only ones (the person's home, this app's
 *    data and sign-ins, the other projects), `readable` folders bound back read-only (the engine's own install), and only
 *    `writable` folders (the project folder, the engine's own state) and a private /tmp writable;
 *  - `files`: single files bound read-only at another path (an account's sign-in, carried in, never written);
 *  - `expose`: ports the program listens on INSIDE, reachable from this machine at a loopback port of its own (OpenCode's
 *    local API), relayed the other way.
 *
 * The relays inside are a small Node program (this Node, bound read-only) that sets them up and then runs the command
 * with the namespace's stdio. The program's exit is bubblewrap's; this side's relays close with it.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { INNER_RELAY } from './local-stream-inner.ts';

export interface HostPort {
  readonly host: string;
  readonly port: number;
}

export interface StreamSandboxSpec {
  /** The bubblewrap binary (../sessions/local-sandbox.ts `sandboxTool`). */
  readonly tool: string;
  readonly command: string;
  readonly args: readonly string[];
  /** Where the program starts (inside one of `writable`). */
  readonly cwd: string;
  /** The program's whole environment (built by the caller; the proxy variables are added here). */
  readonly env: Readonly<Record<string, string>>;
  readonly writable: readonly string[];
  readonly readable: readonly string[];
  readonly hidden: readonly string[];
  readonly files: readonly { readonly from: string; readonly to: string }[];
  readonly loopback: readonly number[];
  /** Where the program may open a tunnel to; empty: nowhere. */
  readonly egress: readonly HostPort[];
  readonly expose: readonly number[];
  readonly stdio: SpawnOptions['stdio'];
  readonly signal?: AbortSignal;
  readonly timeout?: number;
}

export interface StreamSandbox {
  readonly child: ChildProcess;
  /** Each `expose` port → the loopback port on this machine that reaches it. */
  readonly exposed: ReadonlyMap<number, number>;
}

/** The proxy's port inside the namespace (any free number there: the namespace's loopback is its own). */
const PROXY_PORT = 3128;
const MAX_HEAD = 8 * 1024;

/** A folder for the run's control files and sockets; short, since a Unix socket's path is at most 107 bytes. */
async function controlDir(): Promise<string> {
  const base = tmpdir().length > 60 ? '/tmp' : tmpdir();
  return mkdtemp(path.join(base, 'cc-sbx-'));
}

function splice(a: Socket, b: Socket): void {
  a.pipe(b);
  b.pipe(a);
  const close = (): void => {
    a.destroy();
    b.destroy();
  };
  a.on('error', close);
  b.on('error', close);
  a.on('close', close);
  b.on('close', close);
}

const listening = (server: Server, ...where: [string] | [number, string]): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    if (where.length === 1) server.listen(where[0], resolve);
    else server.listen(where[0], where[1], resolve);
  });

/** Whether a CONNECT target is one the run may reach (exact host, lower-cased, and port). */
export const egressAllowed = (allowed: readonly HostPort[], host: string, port: number): boolean =>
  allowed.some((entry) => entry.host.toLowerCase() === host.toLowerCase() && entry.port === port);

/** The CONNECT proxy: one request head, then a tunnel to an allowed target, or 403. */
export function egressProxy(allowed: readonly HostPort[]): Server {
  return createServer((client) => {
    let head = Buffer.alloc(0);
    const refuse = (status: string): void => {
      client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end === -1) {
        if (head.length > MAX_HEAD) refuse('431 Request Header Fields Too Large');
        return;
      }
      client.off('data', onData);
      client.pause();
      const line = head.subarray(0, head.indexOf('\r\n')).toString('latin1');
      const match = /^CONNECT ([A-Za-z0-9.-]+):(\d{1,5}) HTTP\/1\.[01]$/.exec(line);
      const host = match?.[1];
      const port = Number(match?.[2]);
      if (host === undefined || !egressAllowed(allowed, host, port)) {
        refuse('403 Forbidden');
        return;
      }
      const rest = head.subarray(end + 4);
      const upstream = connect(port, host, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (rest.length > 0) upstream.write(rest);
        splice(client, upstream);
        client.resume();
      });
      upstream.once('error', () => {
        if (!client.destroyed) refuse('502 Bad Gateway');
      });
    };
    client.on('data', onData);
    client.on('error', () => client.destroy());
  });
}

/** bubblewrap's arguments for `spec`, its control folder `control` bound in. */
export function streamSandboxArgs(spec: StreamSandboxSpec, control: string, node: string): string[] {
  const depth = (dir: string): number => dir.split(path.sep).length;
  const hidden = [...new Set(spec.hidden.map((dir) => path.resolve(dir)))]
    .sort((x, y) => depth(x) - depth(y))
    .filter((dir, at, all) => !all.slice(0, at).some((outer) => dir.startsWith(`${outer}${path.sep}`)));
  const args = [
    '--die-with-parent',
    '--unshare-net',
    '--unshare-pid',
    '--unshare-ipc',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
  ];
  const readable = [node, ...spec.readable].map((dir) => path.resolve(dir));
  const inside = (dir: string, outer: string): boolean => dir.startsWith(`${outer}${path.sep}`);
  for (const dir of hidden) args.push('--tmpfs', dir);
  for (const dir of readable) args.push('--ro-bind-try', dir, dir);
  // A hidden folder inside a readable one (this app's data inside its own checkout) is hidden again on top of it.
  const again = hidden.filter((dir) => readable.some((outer) => inside(dir, outer)));
  for (const dir of again) args.push('--tmpfs', dir);
  for (const dir of [...spec.writable, control]) args.push('--bind', dir, dir);
  for (const file of spec.files) args.push('--ro-bind', file.from, file.to);
  // The hidden folders are empty AND read-only: nothing written there would reach this machine, but nothing may try.
  for (const dir of hidden) args.push('--remount-ro', dir);
  args.push('--chdir', spec.cwd);
  return args;
}

/** Starts `spec.command` in the sandbox, its stdio streaming; the relays close when it exits. */
export async function openStreamSandbox(spec: StreamSandboxSpec): Promise<StreamSandbox> {
  const control = await controlDir();
  const servers: Server[] = [];
  const cleanup = async (): Promise<void> => {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) =>
            server.close(() => {
              resolve();
            }),
          ),
      ),
    );
    await rm(control, { recursive: true, force: true });
  };
  try {
    const forwards = spec.loopback.map((port) => ({ port, socket: path.join(control, `l${String(port)}.sock`) }));
    for (const forward of forwards) {
      const server = createServer((inside) => {
        splice(inside, connect(forward.port, '127.0.0.1'));
      });
      servers.push(server);
      await listening(server, forward.socket);
    }
    const proxy = spec.egress.length === 0 ? null : { port: PROXY_PORT, socket: path.join(control, 'egress.sock') };
    if (proxy !== null) {
      const server = egressProxy(spec.egress);
      servers.push(server);
      await listening(server, proxy.socket);
    }
    const exposes = spec.expose.map((port) => ({ port, socket: path.join(control, `x${String(port)}.sock`) }));
    const exposed = new Map<number, number>();
    for (const expose of exposes) {
      const server = createServer((outside) => {
        splice(outside, connect(expose.socket));
      });
      servers.push(server);
      await listening(server, 0, '127.0.0.1');
      const address = server.address();
      if (typeof address === 'object' && address !== null) exposed.set(expose.port, address.port);
    }
    const inner = path.join(control, 'relay.mjs');
    const config = path.join(control, 'relay.json');
    await writeFile(inner, INNER_RELAY, { mode: 0o600 });
    await writeFile(
      config,
      JSON.stringify({
        forwards: proxy === null ? forwards : [...forwards, proxy],
        exposes,
        command: spec.command,
        args: spec.args,
      }),
      { mode: 0o600 },
    );
    const proxied: Record<string, string> =
      proxy === null
        ? {}
        : (() => {
            const url = `http://127.0.0.1:${String(proxy.port)}`;
            return { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url };
          })();
    const env = {
      ...spec.env,
      ...proxied,
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
      TMPDIR: '/tmp',
      TMP: '/tmp',
      TEMP: '/tmp',
    };
    const argv = [...streamSandboxArgs(spec, control, process.execPath), '--', process.execPath, inner, config];
    const child = spawn(spec.tool, argv, {
      cwd: spec.cwd,
      env,
      stdio: spec.stdio,
      windowsHide: true,
      ...(spec.signal === undefined ? {} : { signal: spec.signal }),
      ...(spec.timeout === undefined ? {} : { timeout: spec.timeout }),
    });
    child.once('exit', () => void cleanup());
    child.once('error', () => void cleanup());
    return { child, exposed };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
