/**
 * The three things the desktop app asks of a server running this app before (and after) it relays to it
 * (docs/recipes/connect-the-desktop-app-to-a-server.md): what certificate it presents, a sign-in, a sign-out. They
 * run in a short-lived process the app starts for each (./main.ts), so the password only ever passes through that
 * process's stdin and memory.
 *
 *  - `probeServer` opens TLS and reads the certificate's SHA-256 fingerprint. It sends nothing: the person compares
 *    the fingerprint with the one the server shows (Settings › Open on my network, `cuck serve`) before anything is
 *    sent to it.
 *  - `signInToServer` posts the password to the server's gateway (`/__lan/login`, JSON) over a connection that
 *    presented exactly the pinned certificate, checked before a byte is written (packages/cli/src/worker/pin.ts).
 *    The answer is the gateway's session cookie, which the app keeps instead of the password (./session-file.ts).
 *  - `signOutOfServer` ends that session on the server (best effort: disconnecting never waits on it).
 */
import { createHash } from 'node:crypto';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { PinMismatch, pinnedSocket } from '../../../packages/cli/src/worker/pin.ts';
import { hostOf } from './address.ts';
import { isSessionValue } from './session-file.ts';

/** The gateway's sign-in and sign-out routes and its cookie (server/core/lan/gateway.ts, tls.ts). */
export const LOGIN_PATH = '/__lan/login';
export const LOGOUT_PATH = '/__lan/logout';
export const SESSION_COOKIE = 'cuck_lan';

const TIMEOUT_MS = 10_000;
const MAX_ANSWER = 16_384;
const MAX_PASSWORD = 200;

export type ProbeResult =
  | { readonly ok: true; readonly fingerprint: string }
  | { readonly ok: false; readonly code: 'unreachable' | 'not-tls' };

export type SignInError = 'wrong-password' | 'locked' | 'pin-mismatch' | 'unreachable' | 'not-a-server';
export type SignInResult =
  { readonly ok: true; readonly session: string } | { readonly ok: false; readonly code: SignInError };

const portOf = (url: URL): number => Number(url.port === '' ? '443' : url.port);

/** The server's certificate fingerprint (64 lowercase hex), with nothing written to it. */
export function probeServer(serverUrl: string, timeoutMs = TIMEOUT_MS): Promise<ProbeResult> {
  const url = new URL(serverUrl);
  return new Promise((resolve) => {
    const socket = tlsConnect({
      host: url.hostname,
      port: portOf(url),
      ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
      // Reading the certificate is the point: no authority vouches for it, and the person checks it themselves.
      rejectUnauthorized: false,
    });
    const done = (result: ProbeResult): void => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => {
      done({ ok: false, code: 'unreachable' });
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      // A peer that answered, but not with TLS (a plain HTTP server, another protocol).
      const notTls =
        error.code === 'ERR_SSL_WRONG_VERSION_NUMBER' || /wrong version number|packet length/i.test(error.message);
      done({ ok: false, code: notTls ? 'not-tls' : 'unreachable' });
    });
    socket.once('secureConnect', () => {
      const raw = socket.getPeerCertificate().raw as Buffer | undefined;
      if (raw === undefined || raw.length === 0) done({ ok: false, code: 'not-tls' });
      else done({ ok: true, fingerprint: createHash('sha256').update(raw).digest('hex') });
    });
  });
}

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
}

/** One request over a pinned connection; the answer's body is read and dropped (bounded). */
async function pinnedRequest(
  serverUrl: string,
  pin: string,
  method: string,
  path: string,
  headers: Readonly<Record<string, string>>,
  body: string | null,
  timeoutMs: number,
): Promise<Answer> {
  const url = new URL(serverUrl);
  const socket = await pinnedSocket(url, pin, timeoutMs);
  return new Promise<Answer>((resolve, reject) => {
    const bytes = body === null ? null : Buffer.from(body, 'utf8');
    const request = httpRequest(
      {
        method,
        path,
        headers: {
          ...headers,
          host: hostOf(serverUrl),
          ...(bytes === null ? {} : { 'content-length': String(bytes.byteLength) }),
        },
        createConnection: () => socket,
        timeout: timeoutMs,
      },
      (answer) => {
        let size = 0;
        answer.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ANSWER) answer.destroy();
        });
        answer.on('close', () => {
          resolve({ status: answer.statusCode ?? 0, headers: answer.headers });
        });
        answer.resume();
      },
    );
    request.once('timeout', () => request.destroy(new Error('timeout')));
    request.once('error', (error) => {
      socket.destroy();
      reject(error);
    });
    request.end(bytes ?? undefined);
  });
}

/** The session cookie's value from the gateway's `Set-Cookie`, or null. */
export function sessionFromSetCookie(setCookie: readonly string[] | undefined): string | null {
  for (const line of setCookie ?? []) {
    const [pair] = line.split(';');
    const [name, ...rest] = (pair ?? '').trim().split('=');
    const value = rest.join('=');
    if (name === SESSION_COOKIE && isSessionValue(value)) return value;
  }
  return null;
}

/** Signs in with the password; the answer is the session the app keeps, or why not (a code, never a message). */
export async function signInToServer(
  serverUrl: string,
  pin: string,
  password: string,
  timeoutMs = TIMEOUT_MS,
): Promise<SignInResult> {
  if (password.length === 0 || password.length > MAX_PASSWORD) return { ok: false, code: 'wrong-password' };
  let answer: Answer;
  try {
    answer = await pinnedRequest(
      serverUrl,
      pin,
      'POST',
      LOGIN_PATH,
      { 'content-type': 'application/json', accept: 'application/json' },
      JSON.stringify({ password }),
      timeoutMs,
    );
  } catch (error) {
    return { ok: false, code: error instanceof PinMismatch ? 'pin-mismatch' : 'unreachable' };
  }
  if (answer.status === 401) return { ok: false, code: 'wrong-password' };
  if (answer.status === 429) return { ok: false, code: 'locked' };
  const session = answer.status === 204 ? sessionFromSetCookie(answer.headers['set-cookie']) : null;
  return session === null ? { ok: false, code: 'not-a-server' } : { ok: true, session };
}

/** Ends the session on the server. True when the server answered; any failure is false (never thrown). */
export async function signOutOfServer(
  serverUrl: string,
  pin: string,
  session: string,
  timeoutMs = TIMEOUT_MS,
): Promise<boolean> {
  try {
    const answer = await pinnedRequest(
      serverUrl,
      pin,
      'POST',
      LOGOUT_PATH,
      { cookie: `${SESSION_COOKIE}=${session}` },
      null,
      timeoutMs,
    );
    return answer.status > 0 && answer.status < 500;
  } catch {
    return false;
  }
}
