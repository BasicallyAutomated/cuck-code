/**
 * What a stand-in engine tries from where it runs (a sandbox's proof: server/features/swarm/verify-swarm-sandboxed-
 * engine.test.ts). Each attempt's outcome is reported, never thrown: `ok`, `ok:<body>` or the error's code.
 *
 *  - `write`: create each file (and its folder);
 *  - `connect`: open a TCP connection to each 127.0.0.1 port;
 *  - `egress`: GET each `http://host:port/` through `HTTPS_PROXY` (an HTTP CONNECT tunnel), or directly without one.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname } from 'node:path';

interface Plan {
  readonly write?: readonly string[];
  readonly connect?: readonly number[];
  readonly egress?: readonly { readonly host: string; readonly port: number }[];
}

const code = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : String(error);

function opened(port: number, host: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, host, () => {
      resolve(socket);
    });
    socket.once('error', reject);
    socket.setTimeout(5_000, () => {
      socket.destroy();
      reject(new Error('timeout'));
    });
  });
}

/** Reads what `socket` sends until it closes (at most 64 KiB). */
function readAll(socket: Socket): Promise<string> {
  return new Promise((resolve) => {
    let text = '';
    socket.setEncoding('latin1');
    socket.on('data', (chunk: string) => (text = (text + chunk).slice(0, 65_536)));
    socket.on('close', () => {
      resolve(text);
    });
    socket.on('error', () => {
      resolve(text);
    });
  });
}

async function fetchVia(host: string, port: number): Promise<string> {
  const proxy = process.env['HTTPS_PROXY'] ?? null;
  const request = `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`;
  let socket: Socket;
  if (proxy === null) {
    socket = await opened(port, host);
  } else {
    const url = new URL(proxy);
    socket = await opened(Number(url.port), url.hostname);
    socket.write(`CONNECT ${host}:${String(port)} HTTP/1.1\r\nHost: ${host}:${String(port)}\r\n\r\n`);
    const status = await new Promise<string>((resolve) => {
      let head = '';
      const onData = (chunk: Buffer): void => {
        head += chunk.toString('latin1');
        if (head.includes('\r\n\r\n')) {
          socket.off('data', onData);
          resolve(head.split('\r\n')[0] ?? '');
        }
      };
      socket.on('data', onData);
      socket.once('close', () => {
        resolve(head.split('\r\n')[0] ?? 'closed');
      });
    });
    const answered = /^HTTP\/1\.[01] (\d{3})/.exec(status)?.[1] ?? 'none';
    if (answered !== '200') {
      socket.destroy();
      return `proxy:${answered}`;
    }
  }
  socket.write(request);
  const reply = await readAll(socket);
  return `ok:${reply.slice(reply.indexOf('\r\n\r\n') + 4)}`;
}

export async function probe(json: string): Promise<Record<string, string>> {
  const plan = JSON.parse(json) as Plan;
  const results: Record<string, string> = {};
  for (const file of plan.write ?? []) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'escaped');
      results[`write:${file}`] = 'ok';
    } catch (error) {
      results[`write:${file}`] = code(error);
    }
  }
  for (const port of plan.connect ?? []) {
    try {
      (await opened(port, '127.0.0.1')).destroy();
      results[`connect:${String(port)}`] = 'ok';
    } catch (error) {
      results[`connect:${String(port)}`] = code(error);
    }
  }
  for (const target of plan.egress ?? []) {
    try {
      results[`egress:${target.host}:${String(target.port)}`] = await fetchVia(target.host, target.port);
    } catch (error) {
      results[`egress:${target.host}:${String(target.port)}`] = code(error);
    }
  }
  return results;
}
