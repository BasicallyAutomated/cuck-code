/**
 * The preview proxy's two halves over a port forward (./port-socket.ts): one HTTP request, and one WebSocket (or any
 * `Upgrade`) handshake spliced into raw bytes both ways. Node's own HTTP client does the parsing (`createConnection`
 * hands it the forward), so the sandboxed server sees an ordinary request on `localhost:<port>` and the viewer gets
 * an ordinary answer, with the headers made safe on both sides (./headers.ts).
 */
import { request, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  inboundHeaders,
  inboundUpgradeHeaders,
  outboundHeaders,
  rewriteLocation,
  safetyHeaders,
  serializeHead,
} from './headers.ts';

export interface ProxyTarget {
  /** The path and query the sandboxed server sees (`/src/main.ts?t=1`). */
  readonly path: string;
  readonly port: number;
  /** The viewer-side prefix its root maps to (`/pv/<id>/c/<cap>/`), for redirects. */
  readonly base: string;
}

/** Proxies one HTTP request through `upstream`; resolves when the exchange is over (either side). */
export function proxyHttp(
  req: IncomingMessage,
  res: ServerResponse,
  upstream: Duplex,
  target: ProxyTarget,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      upstream.destroy();
      resolve();
    };
    const outgoing = request({
      method: req.method ?? 'GET',
      path: target.path,
      headers: { ...inboundHeaders(req.headers, target.port), connection: 'close' },
      // No `agent`: Node then uses `createConnection` (an agent, even `false`, would dial TCP itself).
      createConnection: () => upstream,
    });
    outgoing.on('response', (answer) => {
      const headers = outboundHeaders(answer.headers);
      const location = headers.location;
      if (typeof location === 'string') headers.location = rewriteLocation(location, target.base);
      res.writeHead(answer.statusCode ?? 502, headers);
      answer.pipe(res);
      answer.on('end', done);
      answer.on('error', done);
    });
    outgoing.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { ...safetyHeaders(), 'content-type': 'text/plain; charset=utf-8' });
        res.end('The preview server did not answer.');
      } else {
        res.destroy();
      }
      done();
    });
    res.on('close', done);
    req.pipe(outgoing);
  });
}

const KEEP_ON_101 = ['sec-websocket-accept', 'sec-websocket-protocol', 'sec-websocket-extensions'] as const;

/**
 * Splices the viewer's upgrade (`client`, with what it already sent past its head) to the sandboxed server through
 * `upstream`. `onClose` runs once when either side ends.
 */
export function proxyUpgrade(
  req: IncomingMessage,
  client: Duplex,
  head: Buffer,
  upstream: Duplex,
  target: Pick<ProxyTarget, 'path' | 'port'>,
  onClose: () => void,
): void {
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    upstream.destroy();
    client.destroy();
    onClose();
  };
  client.on('error', close);
  client.on('close', close);
  const outgoing = request({
    method: 'GET',
    path: target.path,
    headers: inboundUpgradeHeaders(req.headers, target.port),
    createConnection: () => upstream,
  });
  outgoing.on('upgrade', (answer, socket, upgradeHead) => {
    const headers: OutgoingHttpHeaders = { connection: 'Upgrade', upgrade: answer.headers.upgrade ?? 'websocket' };
    for (const name of KEEP_ON_101) {
      const value = answer.headers[name];
      if (value !== undefined) headers[name] = value;
    }
    client.write(serializeHead('HTTP/1.1 101 Switching Protocols', headers));
    if (upgradeHead.length > 0) client.write(upgradeHead);
    if (head.length > 0) socket.write(head);
    socket.on('error', close);
    socket.on('close', close);
    socket.pipe(client);
    client.pipe(socket);
  });
  outgoing.on('response', (answer) => {
    // The server refused the upgrade: pass its answer on (made safe), then close.
    client.write(
      serializeHead(`HTTP/1.1 ${String(answer.statusCode ?? 502)} ${answer.statusMessage ?? ''}`.trimEnd(), {
        ...outboundHeaders(answer.headers),
        connection: 'close',
      }),
    );
    answer.pipe(client);
    answer.on('end', close);
  });
  outgoing.on('error', () => {
    refuseUpgrade(client, 502, 'The server did not answer.');
    close();
  });
  outgoing.end();
}

/** Answers an upgrade with a plain HTTP refusal and closes it. */
export function refuseUpgrade(client: Duplex, status: number, message: string): void {
  if (client.destroyed) return;
  const body = Buffer.from(message);
  client.end(
    serializeHead(`HTTP/1.1 ${String(status)} ${STATUS_TEXT[status] ?? 'Refused'}`, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(body.length),
      connection: 'close',
    }) + message,
  );
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  410: 'Gone',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};
