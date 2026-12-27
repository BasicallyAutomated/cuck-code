/**
 * An HTTP client for URLs people give the server (webhook endpoints, web push endpoints, a code app's fetch proxy):
 * server-side request forgery is the risk, so every call goes through these defences.
 *
 *  - The URL is checked before anything is sent (`checkPublicUrl`): https only, no credentials in it, no `localhost`
 *    or internal-looking names, no IP literal that is private, loopback, link-local (169.254.169.254, the cloud
 *    metadata address), carrier-grade NAT, multicast or otherwise reserved (./addresses.ts).
 *  - DNS is resolved ONCE per connection, by the connection's own `lookup`: every address the name has must be
 *    public, and the socket connects to the address that was checked, so a name that answers a public address to a
 *    check and a private one to the connection (DNS rebinding) cannot be used. The TLS name is still the host's.
 *  - Redirects are never followed (a 302 to http://169.254.169.254/ would skip the check): the answer is returned.
 *  - Time and size are capped: one overall timeout, a request body limit, and a response read stops at
 *    `maxResponseBytes` (the rest is dropped and the socket closed).
 *
 * `allowPrivate` and `allowHttp` exist for tests and local development against a receiver on this machine; nothing
 * in a deployment sets them.
 */
import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicAddress } from './addresses.ts';

export type SafeFetchErrorCode =
  | 'invalid_url'
  /** The destination is not a public address (before or at connect time). */
  | 'blocked'
  | 'dns'
  | 'timeout'
  | 'connection_refused'
  | 'tls'
  | 'too_large';

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;

  constructor(code: SafeFetchErrorCode, message: string) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
  }
}

export interface UrlRules {
  /** Accept `http:` too (local development and tests only). */
  readonly allowHttp?: boolean;
  /** Accept private and loopback destinations (local development and tests only). */
  readonly allowPrivate?: boolean;
}

/** Names that never belong to the public internet (resolvers on a private network may still answer them). */
const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa', '.lan', '.intranet'];

/**
 * Checks a URL without touching the network and answers it parsed; throws `invalid_url` or `blocked` with a message
 * fit for the person who typed it. The connection re-checks the address it really uses.
 */
export function checkPublicUrl(value: string, rules: UrlRules = {}): URL {
  if (!URL.canParse(value)) throw new SafeFetchError('invalid_url', 'The URL is not valid.');
  const url = new URL(value);
  const secure = url.protocol === 'https:';
  if (!secure && !(rules.allowHttp === true && url.protocol === 'http:')) {
    throw new SafeFetchError('invalid_url', 'The URL must start with https://.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new SafeFetchError('invalid_url', 'The URL must not contain a user name or password.');
  }
  if (rules.allowPrivate === true) return url;
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  const lower = host.toLowerCase().replace(/\.$/, '');
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new SafeFetchError('blocked', 'The URL points at a private or reserved address.');
    return url;
  }
  if (lower === 'localhost' || !lower.includes('.') || INTERNAL_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    throw new SafeFetchError('blocked', 'The URL points at a local or internal host name.');
  }
  return url;
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** How a name is resolved (replaceable in tests). */
export type Resolve = (hostname: string) => Promise<readonly ResolvedAddress[]>;

const systemResolve: Resolve = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error !== null) reject(error);
      else resolve(addresses.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 })));
    });
  });

export interface SafeFetchOptions extends UrlRules {
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  /** The request body (POST), text or bytes; its size is capped by `maxRequestBytes`. */
  readonly body?: string | Uint8Array;
  /** The whole call, connection to last byte. Default 10 s. */
  readonly timeoutMs?: number;
  /** Largest request body, in bytes. Default 256 KiB. */
  readonly maxRequestBytes?: number;
  /** How much of the answer is read before the rest is dropped. Default 64 KiB. */
  readonly maxResponseBytes?: number;
  /** Replaces the system resolver (tests). */
  readonly resolve?: Resolve;
  readonly signal?: AbortSignal;
}

export interface SafeFetchResult {
  readonly status: number;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
  /** The answer's text, at most `maxResponseBytes` long (utf-8; a cut character is replaced). */
  readonly body: string;
  /** More was sent than `maxResponseBytes`. */
  readonly truncated: boolean;
  readonly durationMs: number;
}

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'HOSTNAME_MISMATCH',
  'EPROTO',
]);
const REFUSED_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ECONNABORTED',
  'EADDRNOTAVAIL',
]);

function classify(error: unknown): SafeFetchError {
  if (error instanceof SafeFetchError) return error;
  const code = typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : '';
  const message = error instanceof Error ? error.message : 'The request failed.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NODATA' || code === 'ENODATA') {
    return new SafeFetchError('dns', message);
  }
  if (code === 'ETIMEDOUT') return new SafeFetchError('timeout', message);
  if (TLS_CODES.has(code) || code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL')) {
    return new SafeFetchError('tls', message);
  }
  if (REFUSED_CODES.has(code)) return new SafeFetchError('connection_refused', message);
  return new SafeFetchError('connection_refused', message);
}

/** The connection's `lookup`: resolves, requires every address to be public, hands the socket the first one. */
function guardedLookup(resolve: Resolve, allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        const first = addresses[0];
        if (first === undefined) {
          callback(Object.assign(new Error(`No address for ${hostname}`), { code: 'ENOTFOUND' }), '', 4);
          return;
        }
        if (!allowPrivate && addresses.some((entry) => !isPublicAddress(entry.address))) {
          callback(new SafeFetchError('blocked', 'The host resolves to a private or reserved address.'), '', 4);
          return;
        }
        if (options.all === true) callback(null, [{ address: first.address, family: first.family }]);
        else callback(null, first.address, first.family);
      },
      (error: unknown) => {
        callback(error as NodeJS.ErrnoException, '', 4);
      },
    );
  };
}

const flatten = (headers: IncomingHttpHeaders): { name: string; value: string }[] =>
  Object.entries(headers).flatMap(([name, value]) =>
    value === undefined ? [] : (Array.isArray(value) ? value : [value]).map((one) => ({ name, value: one })),
  );

/** One request; see the module comment for what it refuses. Rejects with a `SafeFetchError`. */
export async function safeFetch(value: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const url = checkPublicUrl(value, options);
  const body = options.body;
  const bodyLength = body === undefined ? 0 : typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength;
  const maxRequest = options.maxRequestBytes ?? 256 * 1024;
  if (bodyLength > maxRequest) {
    throw new SafeFetchError('too_large', 'The request body is too large.');
  }
  const maxResponse = options.maxResponseBytes ?? 64 * 1024;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const started = Date.now();
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;

  return new Promise<SafeFetchResult>((resolvePromise, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      action();
    };
    const request = send(
      {
        protocol: url.protocol,
        hostname: host,
        port: url.port === '' ? undefined : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: options.method ?? (body === undefined ? 'GET' : 'POST'),
        headers: {
          'user-agent': 'app-server-webhooks/1',
          ...(body === undefined ? {} : { 'content-length': String(bodyLength) }),
          ...options.headers,
        },
        lookup: guardedLookup(options.resolve ?? systemResolve, options.allowPrivate === true),
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let received = 0;
        let truncated = false;
        response.on('data', (chunk: Buffer) => {
          if (truncated) return;
          const room = maxResponse - received;
          if (chunk.length > room) {
            chunks.push(chunk.subarray(0, room));
            received += room;
            truncated = true;
            // Enough: drop the rest and close the socket instead of downloading it.
            response.destroy();
            done();
            return;
          }
          chunks.push(chunk);
          received += chunk.length;
        });
        const done = () => {
          finish(() => {
            resolvePromise({
              status: response.statusCode ?? 0,
              headers: flatten(response.headers),
              body: Buffer.concat(chunks).toString('utf8'),
              truncated,
              durationMs: Date.now() - started,
            });
          });
        };
        response.on('end', done);
        response.on('error', (error) => {
          if (truncated) done();
          else
            finish(() => {
              reject(classify(error));
            });
        });
        response.on('close', () => {
          if (!response.complete && !truncated) {
            finish(() => {
              reject(new SafeFetchError('connection_refused', 'The connection closed early.'));
            });
          }
        });
      },
    );
    const timer = setTimeout(() => {
      finish(() => {
        reject(new SafeFetchError('timeout', `No answer within ${String(timeoutMs)} ms.`));
        request.destroy();
      });
    }, timeoutMs);
    const onAbort = () => {
      finish(() => {
        reject(new SafeFetchError('timeout', 'The request was cancelled.'));
        request.destroy();
      });
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    request.on('error', (error) => {
      finish(() => {
        reject(classify(error));
      });
    });
    request.end(body);
  });
}
