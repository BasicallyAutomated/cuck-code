/**
 * The LAN page's preview origin (L.17, A2c.3): a project's preview and its published builds are served on the LAN
 * page's OWN second origin (the same address, another port), never on the page's origin. The app's page and a
 * preview then never share an origin, even before the preview's CSP `sandbox` makes it opaque (A0.6).
 *
 * It forwards only the preview routes (`/p/…`, `/pv/…`, their files, storage saves and sockets) and nothing else: no
 * `/v1`, no web build, no sign-in. It adds no credential (the engine's launch token never reaches a preview) and
 * strips the browser's own: the capability in the URL is the only key, exactly as on a hub. A phone's LAN-page cookie
 * arrives here too (cookies ignore the port) and is dropped.
 *
 * TLS (L.17): with the page on HTTPS, this origin is HTTPS too, with the same certificate (tls.ts); plain HTTP on its
 * port only redirects there.
 */
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { Socket } from 'node:net';
import { forwardedFor } from '../http/client-ip.ts';
import { forwardHttp, forwardUpgrade, refuseUpgrade } from './forward.ts';
import { isPreviewRoute } from './gateway.ts';
import { pathOf } from './path.ts';
import { createTlsListener, type LanTlsIdentity } from './tls.ts';

const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } as const;

/** A request path the preview origin forwards: a live preview (`/pv/<id>/…`) or a published build (`/p/<id>/…`). */
export function isPreviewPath(rawUrl: string): boolean {
  const path = pathOf(rawUrl);
  return path !== null && isPreviewRoute(path);
}

export interface PreviewOrigin {
  listen(host: string, port: number): Promise<number>;
  close(): Promise<void>;
}

export function createPreviewOrigin(options: {
  readonly engineUrl: string;
  /** Serve HTTPS with this certificate (the page's, L.17); absent: plain HTTP (the person forced it). */
  readonly tls?: LanTlsIdentity;
}): PreviewOrigin {
  const engine = new URL(options.engineUrl);
  const headersFor = (req: IncomingMessage): IncomingHttpHeaders => {
    const dropped = (name: string): boolean =>
      name === 'cookie' || name === 'authorization' || name.startsWith('x-cuck-') || name.startsWith('x-forwarded');
    const out: IncomingHttpHeaders = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !dropped(name)));
    out.host = engine.host;
    // The client (a preview's password tries count per client): core/http/client-ip.ts.
    Object.assign(out, forwardedFor(req.socket.remoteAddress));
    return out;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    try {
      if (!isPreviewPath(req.url ?? '/')) {
        res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS }).end('Not found');
        return;
      }
      forwardHttp(engine, req, res, headersFor(req), SECURITY_HEADERS);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  };
  const secureServer =
    options.tls === undefined
      ? null
      : createHttpsServer(
          { cert: options.tls.certificate, key: options.tls.privateKey, minVersion: 'TLSv1.2' },
          handle,
        );
  secureServer?.on('tlsClientError', () => undefined);
  const server: Server = secureServer ?? createServer(handle);
  const front = secureServer === null ? null : createTlsListener(secureServer);
  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    try {
      if (!isPreviewPath(req.url ?? '/')) refuseUpgrade(socket, '404 Not Found');
      else forwardUpgrade(engine, req, socket, head, headersFor(req));
    } catch {
      socket.destroy();
    }
  });

  return {
    listen(host, port) {
      if (front !== null) return front.listen(host, port);
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host, port }, () => {
          server.off('error', reject);
          const address = server.address();
          resolve(typeof address === 'object' && address !== null ? address.port : port);
        });
      });
    },
    close() {
      if (front !== null) return front.close();
      return new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
