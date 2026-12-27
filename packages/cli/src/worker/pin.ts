/**
 * The worker's pin on the app's certificate (L.18). An app's worker gateway serves TLS with ONE self-signed
 * certificate per app folder (server/features/machines/certificate.ts); no certificate authority vouches for it, so
 * the worker checks it itself: the certificate's SHA-256 fingerprint is given at pairing (`--pin`, shown in the app's
 * Settings › Workers), stored with the device key, and every later connection, the socket and every transfer alike,
 * must present exactly that certificate. Any other certificate is refused BEFORE a byte of the worker's reaches it
 * (the socket: on the upgrade, before the challenge is answered; a transfer: after the TLS handshake, before the
 * request is written).
 */
import { createHash } from 'node:crypto';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { connect as tlsConnect, TLSSocket } from 'node:tls';

/** A fingerprint as 64 lowercase hex digits (colons, spaces and a `sha256:` prefix dropped); null if it is not one. */
export function normalizePin(text: string): string | null {
  const hex = text
    .trim()
    .replace(/^sha256:/i, '')
    .replace(/[:\s]/g, '')
    .toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

/** The SHA-256 of the certificate a TLS socket's peer presented (lowercase hex); null when there is none. */
export function peerFingerprint(socket: unknown): string | null {
  if (!(socket instanceof TLSSocket)) return null;
  const raw = socket.getPeerCertificate().raw as Buffer | undefined;
  return raw === undefined || raw.length === 0 ? null : createHash('sha256').update(raw).digest('hex');
}

/** Whether a TLS socket's peer presented the pinned certificate. A plain socket never matches. */
export function pinMatches(socket: unknown, pin: string): boolean {
  const presented = peerFingerprint(socket);
  return presented !== null && presented === normalizePin(pin);
}

/** A pinned connection presented another certificate (or none). */
export class PinMismatch extends Error {
  override readonly name = 'PinMismatch';
  constructor() {
    super('the hub presented a certificate other than the one this machine pinned');
  }
}

const headerObject = (headers: HeadersInit | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, name) => {
    out[name] = value;
  });
  return out;
};

/**
 * The TLS socket to `url`, once its peer proved the pinned certificate (also the desktop app's server relay,
 * server/core/remote/relay.ts, which writes nothing before it either).
 */
export function pinnedSocket(url: URL, pin: string, timeoutMs?: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({
      host: url.hostname,
      port: Number(url.port === '' ? '443' : url.port),
      ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
      // No authority vouches for the app's certificate: the pin below is the check, and nothing is written before it.
      rejectUnauthorized: false,
    });
    // No Nagle: a request's small writes go out at once (with it the first answer byte waited ~40 ms).
    socket.setNoDelay(true);
    // A host that never answers (a dropped SYN) fails after `timeoutMs`, not after the operating system's minutes.
    if (timeoutMs !== undefined) socket.setTimeout(timeoutMs, () => socket.destroy(new Error('connect timeout')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      socket.off('error', reject);
      if (timeoutMs !== undefined) socket.setTimeout(0);
      if (pinMatches(socket, pin)) resolve(socket);
      else {
        socket.destroy();
        reject(new PinMismatch());
      }
    });
  });
}

function responseOf(answer: IncomingMessage, method: string): Response {
  const headers = new Headers();
  for (let index = 0; index + 1 < answer.rawHeaders.length; index += 2)
    headers.append(answer.rawHeaders[index] ?? '', answer.rawHeaders[index + 1] ?? '');
  const status = answer.statusCode ?? 502;
  const empty = method === 'HEAD' || status === 204 || status === 304;
  if (empty) answer.resume();
  const body = empty ? null : (Readable.toWeb(answer) as ReadableStream<Uint8Array>);
  return new Response(body, { status, headers });
}

/**
 * A `fetch` for the transfers of a pinned hub (packages/cli/src/worker/sync.ts): `https:` only, the request written
 * only after the pin matched. It covers what the transfers send (a method, headers, a byte or string body).
 */
export function pinnedFetch(pin: string): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.protocol !== 'https:') throw new PinMismatch();
    const socket = await pinnedSocket(url, pin);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body;
    const bytes =
      body === undefined || body === null
        ? null
        : typeof body === 'string'
          ? Buffer.from(body)
          : body instanceof Uint8Array
            ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
            : null;
    if (body !== undefined && body !== null && bytes === null) throw new TypeError('pinnedFetch: unsupported body');
    return new Promise<Response>((resolve, reject) => {
      const request = httpRequest(
        {
          method,
          host: url.hostname,
          port: url.port,
          path: `${url.pathname}${url.search}`,
          headers: {
            ...headerObject(init?.headers),
            host: url.host,
            ...(bytes === null ? {} : { 'content-length': String(bytes.byteLength) }),
          },
          createConnection: () => socket,
        },
        (answer) => {
          resolve(responseOf(answer, method));
        },
      );
      request.once('error', (error) => {
        socket.destroy();
        reject(error);
      });
      init?.signal?.addEventListener('abort', () => request.destroy(new Error('aborted')), { once: true });
      request.end(bytes ?? undefined);
    });
  };
}
