/**
 * `<command> ssh-proxy` (server/features/machines/swarm-ssh/proxy.ts is its other end): the swarm's SSH ProxyCommand.
 * ssh runs it with the stream to a machine's sshd on stdin and stdout. With `--direct <address:port>` it first tries
 * that address straight over the LAN (2 s); otherwise it dials the app's worker gateway over TLS, refuses any
 * certificate but the pinned one before writing a byte (./worker/pin.ts), asks for the machine with the command's
 * token (read from `--token-file`, never on the command line), and once the gateway answers `101` joins the streams.
 */
import { readFile } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { EXIT, type ExitCode } from './exit.ts';
import { sayEngine } from './engine/copy.ts';
import { pinnedSocket } from './worker/pin.ts';

export const SSH_PROXY_PATH = '/v1/machines/ssh-proxy';
export const SSH_PROXY_UPGRADE = 'cuck-ssh-proxy';

export interface SshProxyArgs {
  readonly url: string;
  readonly pin: string;
  readonly tokenFile: string;
  readonly direct: string | null;
  readonly machineId: string;
}

export function parseSshProxyArgs(argv: readonly string[]): SshProxyArgs | 'help' | null {
  const values = new Map<string, string>();
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--help' || arg === '-h') return 'help';
    if (['--url', '--pin', '--token-file', '--direct'].includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined) return null;
      values.set(arg, value);
      index += 1;
    } else if (arg.startsWith('--')) return null;
    else rest.push(arg);
  }
  const url = values.get('--url');
  const pin = values.get('--pin');
  const tokenFile = values.get('--token-file');
  if (url === undefined || pin === undefined || tokenFile === undefined || rest.length !== 1 || rest[0] === undefined)
    return null;
  return { url, pin, tokenFile, direct: values.get('--direct') ?? null, machineId: rest[0] };
}

/** A TCP connection to `address:port` within `timeoutMs`, or null. */
function tryDirect(target: string, timeoutMs: number): Promise<Socket | null> {
  const at = target.lastIndexOf(':');
  const host = target.slice(0, at).replace(/^\[|\]$/g, '');
  const port = Number(target.slice(at + 1));
  if (at <= 0 || !Number.isInteger(port)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(null);
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

/** The relay: the gateway's TLS (pinned), the upgrade asked, its `101` read; what came after it is handed back. */
export async function relaySocket(
  args: SshProxyArgs,
  token: string,
): Promise<{ readonly socket: Duplex; readonly head: Uint8Array }> {
  const base = new URL(args.url.replace(/^wss:/, 'https:'));
  const socket = await pinnedSocket(base, args.pin, 10_000);
  const path = `${SSH_PROXY_PATH}?m=${encodeURIComponent(args.machineId)}`;
  socket.write(
    `GET ${path} HTTP/1.1\r\nHost: ${base.host}\r\nConnection: Upgrade\r\nUpgrade: ${SSH_PROXY_UPGRADE}\r\nAuthorization: Bearer ${token}\r\n\r\n`,
  );
  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buffered.length > 8192) fail(new Error('the gateway answered too much'));
        return;
      }
      socket.off('data', onData);
      socket.off('error', fail);
      const status = buffered.subarray(0, buffered.indexOf('\r\n')).toString('latin1');
      if (!/^HTTP\/1\.1 101\b/.test(status)) {
        socket.destroy();
        reject(new RelayRefused(status.replace(/^HTTP\/1\.1 /, '')));
        return;
      }
      resolve({ socket, head: buffered.subarray(end + 4) });
    };
    const fail = (error: Error): void => {
      socket.destroy();
      reject(error);
    };
    socket.on('data', onData);
    socket.once('error', fail);
  });
}

export class RelayRefused extends Error {
  readonly status: string;
  constructor(status: string) {
    super(status);
    this.status = status;
  }
}

/** Runs the proxy on `stdin`/`stdout` until either side ends. */
export async function sshProxyMain(
  argv: readonly string[],
  io: {
    readonly stdin: NodeJS.ReadableStream;
    readonly stdout: NodeJS.WritableStream;
    readonly stderr: NodeJS.WritableStream;
  },
): Promise<ExitCode> {
  const args = parseSshProxyArgs(argv);
  if (args === 'help') {
    io.stdout.write(`${sayEngine('sshProxy.help')}\n`);
    return EXIT.ok;
  }
  if (args === null) {
    io.stderr.write(`${sayEngine('sshProxy.usage')}\n`);
    return EXIT.usage;
  }
  let stream: Duplex;
  let head: Uint8Array = new Uint8Array(0);
  try {
    const direct = args.direct === null ? null : await tryDirect(args.direct, 2_000);
    if (direct !== null) stream = direct;
    else {
      const token = (await readFile(args.tokenFile, 'utf8')).trim();
      const relayed = await relaySocket(args, token);
      stream = relayed.socket;
      head = relayed.head;
    }
  } catch (error) {
    if (error instanceof RelayRefused)
      io.stderr.write(`${sayEngine('sshProxy.refused', { machine: args.machineId, status: error.status })}\n`);
    else
      io.stderr.write(
        `${sayEngine('sshProxy.failed', { machine: args.machineId, message: error instanceof Error ? error.message : String(error) })}\n`,
      );
    return EXIT.failed;
  }
  if (head.length > 0) io.stdout.write(head);
  return new Promise<ExitCode>((resolve) => {
    let done = false;
    const finish = (code: ExitCode): void => {
      if (done) return;
      done = true;
      stream.destroy();
      resolve(code);
    };
    io.stdin.pipe(stream);
    stream.pipe(io.stdout, { end: false });
    io.stdin.on('end', () => {
      stream.end();
    });
    stream.on('end', () => {
      finish(EXIT.ok);
    });
    stream.on('close', () => {
      finish(EXIT.ok);
    });
    stream.on('error', () => {
      finish(EXIT.failed);
    });
  });
}
