/**
 * Runs INSIDE an egress sandbox (copied into its /work by scripts/verify/egress.ts; Node 24 strips the types).
 * Each mode prints one JSON line, so the verify reads what the sandbox saw rather than an exit code:
 *
 *   connect <host> <port>         CONNECT through the proxy ($HTTPS_PROXY): status and X-Egress-Refused
 *   https <host> <path>           CONNECT, then TLS and a GET: the upstream's status and how many bytes came back
 *   http <url> [<header> <value>] plain HTTP through the proxy (absolute form)
 *   direct <address> <port>       a TCP connect WITHOUT the proxy (must fail: no route)
 *   dns <name>                    a lookup from inside (must fail: the sandbox resolves nothing outside)
 */
import { lookup } from 'node:dns/promises';
import { request } from 'node:http';
import { connect } from 'node:net';
import { connect as tls } from 'node:tls';

const proxy = new URL(process.env['HTTPS_PROXY'] ?? 'http://egress:3128');
const out = (value: object): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

function tunnel(
  host: string,
  port: number,
): Promise<{ status: number; refused: string | null; socket: import('node:net').Socket }> {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(proxy.port), proxy.hostname);
    socket.setTimeout(20_000, () => socket.destroy(new Error('timeout')));
    socket.once('error', reject);
    socket.write(`CONNECT ${host}:${String(port)} HTTP/1.1\r\nHost: ${host}:${String(port)}\r\n\r\n`);
    let head = '';
    const onData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      const end = head.indexOf('\r\n\r\n');
      if (end === -1) return;
      socket.off('data', onData);
      const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(head)?.[1] ?? 0);
      const refused = /X-Egress-Refused: (\S+)/i.exec(head)?.[1] ?? null;
      resolve({ status, refused, socket });
    };
    socket.on('data', onData);
  });
}

async function main(argv: readonly string[]): Promise<void> {
  const [mode = '', a = '', b = '', c = ''] = argv;
  try {
    if (mode === 'connect') {
      const { status, refused, socket } = await tunnel(a, Number(b));
      socket.destroy();
      out({ status, refused });
      return;
    }
    if (mode === 'https') {
      const { status, refused, socket } = await tunnel(a, 443);
      if (status !== 200) {
        socket.destroy();
        out({ status, refused });
        return;
      }
      const secure = tls({ socket, servername: a });
      secure.write(`GET ${b} HTTP/1.1\r\nHost: ${a}\r\nUser-Agent: egress-probe\r\nConnection: close\r\n\r\n`);
      const chunks: Buffer[] = [];
      secure.on('data', (chunk: Buffer) => chunks.push(chunk));
      await new Promise((resolve) => secure.on('close', resolve));
      const text = Buffer.concat(chunks).toString('latin1');
      out({ status, upstream: Number(/^HTTP\/1\.\d (\d{3})/.exec(text)?.[1] ?? 0), bytes: text.length });
      return;
    }
    if (mode === 'http') {
      const headers: Record<string, string> = b === '' ? {} : { [b]: c };
      const answer = await new Promise<{ status: number; refused: string | null }>((resolve, reject) => {
        const req = request({ host: proxy.hostname, port: Number(proxy.port), path: a, headers }, (res) => {
          res.resume();
          const refused = res.headers['x-egress-refused'];
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, refused: typeof refused === 'string' ? refused : null });
          });
        });
        req.on('error', reject);
        req.end();
      });
      out(answer);
      return;
    }
    if (mode === 'direct') {
      const result = await new Promise<string>((resolve) => {
        const socket = connect(Number(b), a);
        socket.setTimeout(4000, () => {
          socket.destroy();
          resolve('timeout');
        });
        socket.once('connect', () => {
          socket.destroy();
          resolve('connected');
        });
        socket.once('error', (error: NodeJS.ErrnoException) => {
          resolve(`error:${error.code ?? 'unknown'}`);
        });
      });
      out({ result });
      return;
    }
    if (mode === 'dns') {
      const found = await lookup(a, { all: true }).then(
        (entries) => entries.map((entry) => entry.address),
        (error: unknown) => `error:${(error as NodeJS.ErrnoException).code ?? 'unknown'}`,
      );
      out({ result: found });
      return;
    }
    out({ error: `unknown mode ${mode}` });
  } catch (error) {
    out({ error: error instanceof Error ? error.message : String(error) });
  }
}

void main(process.argv.slice(2));
