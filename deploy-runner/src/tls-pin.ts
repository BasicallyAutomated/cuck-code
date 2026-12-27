/**
 * Certificate pinning for the runner's own HTTPS calls (health checks, the audit copy). A deployment that serves its
 * page with its own self-signed certificate is reached with that certificate PINNED: the SHA-256 of its DER bytes,
 * compared before a single byte of the request is written. There is no "accept any certificate" mode: a call with
 * no pin verifies the certificate against the system's authorities as usual, and a call with a pin accepts exactly
 * that certificate and nothing else (fail closed).
 *
 *   sha256/<base64 of the 32 bytes>            what `openssl x509 -outform der | openssl dgst -sha256 -binary | base64` prints
 *   sha256:<64 hex digits, colons allowed>     what `openssl x509 -noout -fingerprint -sha256` prints
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import { connect } from 'node:tls';

const BASE64_PIN = /^sha256\/([A-Za-z0-9+/]{43}=)$/;
const HEX_PIN = /^sha256:((?:[0-9A-Fa-f]{2}:?){31}[0-9A-Fa-f]{2})$/;
const BODY_CAP = 1_000_000;

/** The 32 pinned bytes, or null when `text` is not a pin in one of the two forms. */
export function parseTlsPin(text: string): Buffer | null {
  const base64 = BASE64_PIN.exec(text);
  if (base64 !== null) {
    const bytes = Buffer.from(base64[1] ?? '', 'base64');
    return bytes.length === 32 ? bytes : null;
  }
  const hex = HEX_PIN.exec(text);
  if (hex !== null) return Buffer.from((hex[1] ?? '').replace(/:/g, ''), 'hex');
  return null;
}

/** The pin of a certificate's DER bytes, in the base64 form. */
export const pinOf = (der: Uint8Array): string => `sha256/${createHash('sha256').update(der).digest('base64')}`;

export class PinMismatch extends Error {
  override readonly name = 'PinMismatch';
}

export interface PinnedAnswer {
  readonly status: number;
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
}

/**
 * One HTTPS request to `url` that goes ahead only when the server's certificate matches `pin`. The TLS handshake is
 * finished and the certificate compared FIRST; only then is the HTTP request written over that socket, so a server
 * with any other certificate never sees the request.
 */
export function pinnedRequest(
  url: string,
  init: {
    readonly method: 'GET' | 'POST';
    readonly body?: string;
    readonly headers?: Readonly<Record<string, string>>;
  },
  pin: string,
  timeoutMs = 10_000,
): Promise<PinnedAnswer> {
  const expected = parseTlsPin(pin);
  if (expected === null) return Promise.reject(new Error('not a certificate pin (sha256/<base64> or sha256:<hex>)'));
  const target = new URL(url);
  if (target.protocol !== 'https:') return Promise.reject(new Error('a pinned call must be https'));
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const port = target.port === '' ? 443 : Number(target.port);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, answer?: PinnedAnswer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error !== null) {
        socket.destroy();
        reject(error);
      } else if (answer !== undefined) resolve(answer);
    };
    const socket = connect({
      host,
      port,
      // An IP address is never a server name (SNI); a name is.
      ...(isIP(host) === 0 ? { servername: host } : {}),
      // Verification is the pin below, compared before anything is sent; the authorities never decide.
      rejectUnauthorized: false,
      ALPNProtocols: ['http/1.1'],
    });
    const timer = setTimeout(() => {
      finish(new Error(`no answer within ${String(Math.round(timeoutMs / 1000))} s`));
    }, timeoutMs);
    socket.once('error', (error: Error) => {
      finish(error);
    });
    socket.once('secureConnect', () => {
      const raw = socket.getPeerCertificate(false).raw as Buffer | undefined;
      const seen = raw === undefined ? null : createHash('sha256').update(raw).digest();
      if (seen === null || !timingSafeEqual(seen, expected)) {
        finish(
          new PinMismatch(
            `the certificate at ${target.host} is ${raw === undefined ? 'missing' : pinOf(raw)}, not the pinned one`,
          ),
        );
        return;
      }
      const request = httpRequest(
        {
          method: init.method,
          host,
          port,
          path: `${target.pathname}${target.search}`,
          // No `agent`: with one (even `agent: false`, which makes a fresh one) Node opens its own plain connection
          // and ignores this one.
          createConnection: () => socket,
          headers: {
            host: target.host,
            connection: 'close',
            ...(init.body === undefined
              ? {}
              : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(init.body)) }),
            ...init.headers,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size <= BODY_CAP) chunks.push(chunk);
          });
          response.on('end', () => {
            finish(null, {
              status: response.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8').slice(0, BODY_CAP),
              headers: response.headers,
            });
            socket.end();
          });
          response.on('error', (error) => {
            finish(error);
          });
        },
      );
      request.on('error', (error) => {
        finish(error);
      });
      request.end(init.body);
    });
  });
}
