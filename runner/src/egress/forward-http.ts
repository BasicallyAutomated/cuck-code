/**
 * Absolute-form requests through the egress proxy (A4b.3): `GET http://deb.debian.org/… HTTP/1.1`, what apt and other
 * http-only clients send to a proxy, decided, scanned and logged like a tunnel, then sent on to the checked address
 * with the original Host header. The request line, headers and body are scanned for canaries before a byte goes
 * upstream; hop-by-hop and `Proxy-*` headers never leave.
 *
 * An absolute `https://` URL is taken too (2026-11-29, the browser tools): the proxy opens the TLS to the checked
 * address itself, verifying the host's certificate against its name, so it sees the METHOD a client sends. That is
 * how a page under test reaches the page-asset hosts (GET and HEAD only, ./decide.ts step 7): the browser hands each
 * such request to the proxy in this form instead of tunnelling it. Any other client may use it as well; the same
 * policy decides it. HTTPS through CONNECT stays a tunnel the proxy never sees inside.
 */
import { request, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import { connect as tlsConnect } from 'node:tls';
import type { EgressProxy, ProxyListener } from './proxy.ts';
import { refuse } from './proxy.ts';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function target(raw: string | undefined): URL | null {
  try {
    const url = new URL(raw ?? '');
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.username === '' && url.password === ''
      ? url
      : null;
  } catch {
    return null;
  }
}

export async function forwardPlainHttp(
  proxy: EgressProxy,
  listener: ProxyListener,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const exchange = proxy.exchange(listener, req.method ?? 'GET', req.headers['proxy-authorization']);
  const url = target(req.url);
  if (url === null) {
    refuse(req.socket, exchange, 'bad_request');
    return;
  }
  exchange.host = url.hostname.toLowerCase();
  const secure = url.protocol === 'https:';
  exchange.port = url.port === '' ? (secure ? 443 : 80) : Number(url.port);
  const scanner = proxy.canary.scanner(listener.policy?.canaries ?? []);
  if (proxy.scan(listener, exchange, scanner, req.url ?? '', 'target')) return;
  if (proxy.scan(listener, exchange, scanner, req.rawHeaders.join('\n'), 'headers')) return;
  // The body is held until the destination is decided (bounded by Node's own socket buffering).
  req.pause();
  const where = await proxy.destination(listener, exchange);
  if ('refused' in where) {
    refuse(req.socket, exchange, where.refused);
    return;
  }
  const headers: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(name) && value !== undefined) headers[name] = value;
  }
  headers.host = url.host;
  headers.connection = 'close';
  const upstream = request({
    host: where.address,
    port: where.port,
    method: req.method,
    path: `${url.pathname}${url.search}`,
    headers,
    setHost: false,
    // https: the TLS to the checked address, its certificate verified against the URL's host name (never the address).
    createConnection: () => {
      const raw = proxy.connectTo(where.address, where.port);
      return secure
        ? tlsConnect({ socket: raw, servername: url.hostname, ALPNProtocols: ['http/1.1'], ...proxy.tlsOptions() })
        : raw;
    },
  });
  upstream.on('response', (answer) => {
    exchange.status = answer.statusCode ?? null;
    const out: OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(answer.headers)) {
      if (!HOP_BY_HOP.has(name) && value !== undefined) out[name] = value;
    }
    res.writeHead(answer.statusCode ?? 502, out);
    answer.on('data', (chunk: Buffer) => {
      exchange.bytesDown += chunk.length;
      res.write(chunk);
    });
    answer.on('end', () => {
      res.end();
      exchange.finish('allowed');
    });
    answer.on('error', () => {
      res.destroy();
      exchange.finish('allowed');
    });
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else refuse(req.socket, exchange, 'connect_failed', 502);
  });
  req.on('data', (chunk: Buffer) => {
    if (proxy.scan(listener, exchange, scanner, chunk, 'body')) {
      upstream.destroy();
      return;
    }
    exchange.bytesUp += chunk.length;
    upstream.write(chunk);
  });
  req.on('end', () => upstream.end());
  req.resume();
  res.on('close', () => {
    upstream.destroy();
    exchange.finish(exchange.status === null ? 'connect_failed' : 'allowed');
  });
}
