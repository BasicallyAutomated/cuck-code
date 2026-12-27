/**
 * TLS for the LAN page (L.17, with L.18's certificate). The page and its preview origin serve HTTPS with the app's
 * own certificate: the one the worker gateway pins (server/features/machines/certificate.ts), or the person's own
 * certificate when they put one in the app folder (`LAN_TLS_CERT` / `LAN_TLS_KEY`, passed by the desktop app,
 * src-tauri/src/engine.rs `lan_tls_files`).
 *
 *  - ONE port per listener speaks both: the first byte of a connection says which (0x16, a TLS handshake record, or
 *    anything else, plain HTTP). A phone typing `10.10.1.5:47800` (a browser tries plain HTTP first) is answered with
 *    a redirect to `https://` on the same address and port, the address the page was bound to, never the Host header.
 *  - Over plain HTTP nothing else is answered. A sign-in posted there is refused BEFORE its body is read
 *    (`https-required`), so the password is never parsed, never checked and never counted as an attempt; the
 *    connection is closed after the answer, so the rest of the body is not read either.
 *  - The certificate source is a per-app hook (`provideLanCertificate`), filled by the machines feature with its
 *    pinned certificate, so the LAN feature does not import the machines feature (which already reads the LAN page).
 */
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import { createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import { ENGINE_PAGE_PASSWORD_PATH } from '../../../src/api/worker/local-engine.ts';
import type { AppServices } from '../module.ts';
import { pathOf } from './path.ts';

/** The certificate the page presents: PEM certificate, PEM key, and the SHA-256 fingerprint a person checks. */
export interface LanTlsIdentity {
  readonly certificate: string;
  readonly privateKey: string;
  /** SHA-256 of the certificate's DER, `AB:CD:…` (as browsers' certificate viewers print it). */
  readonly fingerprint: string;
  /** `app`: the app's own pinned certificate (L.18); `own`: the person's (LAN_TLS_CERT / LAN_TLS_KEY). */
  readonly source: 'app' | 'own';
}

const providers = new WeakMap<AppServices, () => LanTlsIdentity>();

/** The machines feature hands its pinned certificate to the LAN page (server/features/machines/module.ts). */
export function provideLanCertificate(services: AppServices, certificate: () => LanTlsIdentity): void {
  providers.set(services, certificate);
}

/** The app's pinned certificate for the LAN page, if a feature provided one. */
export const lanCertificateOf = (services: AppServices): (() => LanTlsIdentity) | undefined => providers.get(services);

/** `AB:CD:…` of a PEM certificate. Throws on a malformed one. */
export const fingerprintOf = (certificate: string): string => new X509Certificate(certificate).fingerprint256;

/**
 * The person's own certificate from its two files: read, parsed, and checked to belong together (a key for another
 * certificate would fail every handshake). Throws with a content-free message when any of that fails.
 */
export function ownCertificate(certFile: string, keyFile: string): LanTlsIdentity {
  let certificate: string;
  let privateKey: string;
  try {
    certificate = readFileSync(certFile, 'utf8');
    privateKey = readFileSync(keyFile, 'utf8');
  } catch {
    throw new Error('the LAN page certificate files could not be read');
  }
  let x509: X509Certificate;
  try {
    x509 = new X509Certificate(certificate);
  } catch {
    throw new Error('the LAN page certificate is not a PEM certificate');
  }
  let matches: boolean;
  try {
    matches = x509.checkPrivateKey(createPrivateKey(privateKey));
  } catch {
    matches = false;
  }
  if (!matches) throw new Error('the LAN page key does not belong to its certificate');
  return { certificate, privateKey, fingerprint: x509.fingerprint256, source: 'own' };
}

/** The first byte of a TLS connection: a handshake record (RFC 8446 § 5.1, ContentType handshake = 22). */
const TLS_HANDSHAKE = 0x16;
const FIRST_BYTE_MS = 10_000;

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
} as const;

/** The sign-in route (gateway.ts): over plain HTTP it is refused before its body is read. */
export const LOGIN_PATH = '/__lan/login';

/** The page's own password change (page-password.ts): like the sign-in, refused over plain HTTP before it is read. */
export const PASSWORD_PATH = ENGINE_PAGE_PASSWORD_PATH;

/**
 * What a plain-HTTP request on a TLS port is answered (exported for the unit tests): `redirect` (a GET or HEAD, to
 * the same path on `https://`) or `refuse` (anything else, the sign-in included: a POST is never redirected, since a
 * 307/308 would have the browser send the password again, and the first copy already crossed in clear).
 */
export function plainAnswer(method: string, rawUrl: string): 'redirect' | 'refuse' {
  const path = pathOf(rawUrl);
  if (path === null || path === LOGIN_PATH || path === PASSWORD_PATH) return 'refuse';
  return method === 'GET' || method === 'HEAD' ? 'redirect' : 'refuse';
}

export interface TlsListener {
  /** Listens on `host:port` (0: any free port); answers the port. */
  listen(host: string, port: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * A listener that serves `secure` (an HTTPS server holding the handlers) to TLS connections and redirects plain HTTP
 * ones to `https://<host>:<port>` (the bound address, never the request's Host).
 */
export function createTlsListener(secure: HttpsServer): TlsListener {
  let origin = '';
  const plain: HttpServer = createHttpServer((req: IncomingMessage, res) => {
    const rawUrl = req.url ?? '/';
    const answer = plainAnswer(req.method ?? 'GET', rawUrl);
    // Nothing of a plain request is read: not its body, not its cookie. The connection closes after the answer.
    if (answer === 'redirect') {
      const path = pathOf(rawUrl) ?? '/';
      const query = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?')) : '';
      res.writeHead(308, { location: `${origin}${path}${query}`, connection: 'close', ...SECURITY_HEADERS });
      res.end();
      return;
    }
    res.writeHead(403, { 'content-type': 'application/json', connection: 'close', ...SECURITY_HEADERS });
    res.end(JSON.stringify({ error: 'https-required', message: 'Open this page over https://.' }));
  });
  // A plain socket upgrade (ws://) is never forwarded: the page's socket is wss:// on the same port.
  plain.on('upgrade', (_req: IncomingMessage, socket: Socket) => {
    socket.end('HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
  });
  plain.on('clientError', (_error, socket: Socket) => {
    socket.destroy();
  });

  const sockets = new Set<Socket>();
  // No Nagle: the server's handshake flight and each small answer go out at once (with Nagle the first byte on a new
  // TLS connection waited ~40 ms for the client's delayed ACK).
  const front: NetServer = createNetServer({ noDelay: true }, (socket) => {
    socket.setNoDelay(true);
    sockets.add(socket);
    socket.once('close', () => {
      sockets.delete(socket);
    });
    socket.setTimeout(FIRST_BYTE_MS, () => {
      socket.destroy();
    });
    socket.once('error', () => {
      socket.destroy();
    });
    socket.once('data', (first: Buffer) => {
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(first);
      // The TLS and HTTP servers take the connection as if they had accepted it themselves.
      (first[0] === TLS_HANDSHAKE ? secure : plain).emit('connection', socket);
      process.nextTick(() => {
        socket.resume();
      });
    });
  });

  return {
    listen(host, port) {
      return new Promise((resolve, reject) => {
        front.once('error', reject);
        front.listen({ host, port }, () => {
          front.off('error', reject);
          const address = front.address();
          const bound = typeof address === 'object' && address !== null ? address.port : port;
          origin = `https://${host.includes(':') ? `[${host}]` : host}:${String(bound)}`;
          resolve(bound);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        front.close(() => {
          resolve();
        });
        // Every connection it took, whichever server it went to (and those still waiting for their first byte).
        for (const socket of sockets) socket.destroy();
      });
    },
  };
}
