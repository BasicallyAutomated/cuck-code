/**
 * Sending a transfer to a SERVED page (docs/architecture/lan-page.md): a `{command} serve` box or a desktop app's
 * "Open on my network" page, reached at `https://<address>:47800`. Two things stand between this terminal and its
 * `/v1/*`, and both are handled here before anything of the person's is written:
 *
 *  - **The certificate.** The page serves HTTPS with the app's own self-signed certificate, which no authority
 *    vouches for. It is checked by its SHA-256 fingerprint, the same way a worker pins the app (../worker/pin.ts,
 *    reused as is): the first time, the fingerprint is shown and the person is asked (or `--pin` names it); the yes is
 *    remembered per server in `<config dir>/server-pins.json`; a server presenting another certificate later is
 *    refused, unless `--pin` names the new one. Every request after that goes through `pinnedFetch`, so nothing is
 *    written to a connection whose certificate is not the pinned one.
 *  - **The password.** When the page has one, `/v1` answers 401 `password-required` until the terminal signs in at
 *    `/__lan/login` (JSON `{ password }`), which sets the `cuck_lan` session cookie. The password is asked without
 *    echo (or read from stdin with `--password-stdin`), sent once, and never stored or printed; the cookie lives in
 *    this process only and is signed out (`/__lan/logout`) when the transfer ends.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { isIP } from 'node:net';
import { say } from '../copy.ts';
import { CliError, EXIT } from '../exit.ts';
import type { CliPaths } from '../paths.ts';
import { normalizePin, peerFingerprint, pinnedFetch } from '../worker/pin.ts';

/** The page's sign-in, sign-out and session cookie (server/core/lan/gateway.ts). */
export const LOGIN_PATH = '/__lan/login';
export const LOGOUT_PATH = '/__lan/logout';
export const SESSION_COOKIE = 'cuck_lan';
const CONNECT_TIMEOUT_MS = 10_000;

export type ServedFetch = (input: URL, init: RequestInit) => Promise<Response>;

export interface ServedConnection {
  /** The fetch every request to the server goes through: pinned, with the session cookie when there is one. */
  readonly fetch: ServedFetch;
  /** Signs the session out (best effort). */
  dispose(): Promise<void>;
}

export interface ServedOptions {
  /** The server's URL (`https://…`). */
  readonly server: string;
  readonly paths: CliPaths;
  /** `--pin`: the fingerprint the person expects (normalized), or null. */
  readonly pin: string | null;
  readonly passwordStdin: boolean;
  readonly stdin: NodeJS.ReadableStream & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown };
  /** Where the lines about the certificate go (stderr under --json). */
  readonly report: (line: string) => void;
  /** A yes/no question; null when there is no one to ask. */
  readonly ask: ((question: string) => Promise<boolean>) | null;
  /** The password, asked without echo; null when there is no terminal. */
  readonly password: (() => Promise<string>) | null;
}

/** Whether a server is reached as a served page (HTTPS, its certificate pinned). */
export function isServedUrl(server: string): boolean {
  try {
    return new URL(server).protocol === 'https:';
  } catch {
    return false;
  }
}

/** `ab12…` as `AB:12:…`, the way Settings › Open on my network and certificate viewers print it. */
export const showFingerprint = (hex: string): string => (hex.toUpperCase().match(/.{2}/g) ?? []).join(':');

/** The remembered certificates: `<config dir>/server-pins.json`, `{ version: 1, pins: { <origin>: <hex> } }`. */
export const pinFileOf = (paths: CliPaths): string => path.join(paths.configDir, 'server-pins.json');

export async function readPins(paths: CliPaths): Promise<Readonly<Record<string, string>>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(pinFileOf(paths), 'utf8'));
    const pins = typeof parsed === 'object' && parsed !== null ? (parsed as { pins?: unknown }).pins : null;
    if (typeof pins !== 'object' || pins === null) return {};
    const out: Record<string, string> = {};
    for (const [origin, value] of Object.entries(pins)) {
      const pin = typeof value === 'string' ? normalizePin(value) : null;
      if (pin !== null) out[origin] = pin;
    }
    return out;
  } catch {
    return {};
  }
}

async function savePin(paths: CliPaths, origin: string, pin: string): Promise<void> {
  const file = pinFileOf(paths);
  const pins = { ...(await readPins(paths)), [origin]: pin };
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ version: 1, pins }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

/** The SHA-256 of the certificate the server presents (lowercase hex). Nothing is written on that connection. */
export function presentedFingerprint(url: URL, timeoutMs = CONNECT_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({
      host: url.hostname,
      port: Number(url.port === '' ? '443' : url.port),
      ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}),
      // No authority vouches for the page's certificate: its fingerprint is what is checked, by the caller.
      rejectUnauthorized: false,
    });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('connect timeout')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      const fingerprint = peerFingerprint(socket);
      socket.destroy();
      if (fingerprint === null) reject(new Error('no certificate'));
      else resolve(fingerprint);
    });
  });
}

/** Decides whether the presented certificate is trusted: the remembered pin, `--pin`, or the person's yes. */
async function trust(options: ServedOptions, origin: string, presented: string): Promise<void> {
  const saved = (await readPins(options.paths))[origin] ?? null;
  const shown = { server: origin, presented: showFingerprint(presented) };
  if (saved === presented) return;
  if (options.pin !== null && options.pin !== presented)
    throw new CliError(EXIT.failed, say('transfer.pinWrongGiven', { ...shown, given: showFingerprint(options.pin) }));
  if (saved !== null && options.pin === null)
    throw new CliError(EXIT.failed, say('transfer.pinChanged', { ...shown, saved: showFingerprint(saved) }));
  if (options.pin === null) {
    if (options.ask === null) throw new CliError(EXIT.usage, say('transfer.pinNeeded', shown));
    options.report(say('transfer.pinFirst', { server: origin, fingerprint: shown.presented }));
    if (!(await options.ask(say('transfer.pinTrust', { server: origin }))))
      throw new CliError(EXIT.failed, say('transfer.pinNotTrusted'));
  }
  await savePin(options.paths, origin, presented);
  options.report(say('transfer.pinSaved', { server: origin, file: pinFileOf(options.paths) }));
}

const cookieOf = (response: Response): string | null => {
  for (const line of response.headers.getSetCookie()) {
    const match = new RegExp(`^\\s*${SESSION_COOKIE}=([^;]+)`).exec(line);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
};

async function needsPassword(fetch: ServedFetch, origin: string): Promise<boolean> {
  const response = await fetch(new URL('/v1/', origin), { method: 'GET', headers: { accept: 'application/json' } });
  if (response.status !== 401) {
    await response.body?.cancel();
    return false;
  }
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null && (body as { error?: unknown }).error === 'password-required';
}

/** All of stdin, less one trailing newline (the password never travels on a command line). */
async function readStdinPassword(stdin: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function readPassword(options: ServedOptions, origin: string): Promise<string> {
  if (options.passwordStdin) return readStdinPassword(options.stdin);
  if (options.password === null) throw new CliError(EXIT.usage, say('transfer.passwordNeeded', { server: origin }));
  return options.password();
}

async function signIn(fetch: ServedFetch, origin: string, password: string): Promise<string> {
  const response = await fetch(new URL(LOGIN_PATH, origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ password }),
  });
  await response.body?.cancel();
  if (response.status === 401) throw new CliError(EXIT.auth, say('transfer.passwordWrong', { server: origin }));
  if (response.status === 429) throw new CliError(EXIT.auth, say('transfer.passwordLocked', { server: origin }));
  const cookie = response.ok ? cookieOf(response) : null;
  if (cookie === null)
    throw new CliError(EXIT.failed, say('transfer.loginFailed', { server: origin, status: response.status }));
  return cookie;
}

/** The pinned connection to a served page, signed in when it has a password. */
export async function openServed(options: ServedOptions): Promise<ServedConnection> {
  const url = new URL(options.server);
  const origin = url.origin;
  let presented: string;
  try {
    presented = await presentedFingerprint(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(EXIT.failed, say('transfer.unreachable', { server: origin, message }));
  }
  await trust(options, origin, presented);
  const pinned = pinnedFetch(presented);
  let cookie: string | null = null;
  const fetch: ServedFetch = async (input, init) => {
    const headers = new Headers(init.headers);
    if (cookie !== null) headers.set('cookie', `${SESSION_COOKIE}=${cookie}`);
    // pinnedFetch writes bytes or text; an upload's chunk arrives as a Blob.
    const body = init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : init.body;
    return pinned(input, { ...init, headers, ...(body === undefined || body === null ? {} : { body }) });
  };
  if (await needsPassword(fetch, origin)) cookie = await signIn(fetch, origin, await readPassword(options, origin));
  return {
    fetch,
    async dispose() {
      if (cookie === null) return;
      await fetch(new URL(LOGOUT_PATH, origin), { method: 'POST' })
        .then((response) => response.body?.cancel())
        .catch(() => undefined);
      cookie = null;
    },
  };
}

/** Asks for the password on the terminal without echoing it. */
export async function askHidden(
  stdin: NodeJS.ReadableStream & { readonly isTTY?: boolean },
  stdout: { write(text: string): unknown },
  question: string,
): Promise<string> {
  stdout.write(question);
  // What is typed is echoed to this sink, which drops it.
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({ input: stdin, output: muted, terminal: stdin.isTTY === true });
  try {
    return await rl.question('');
  } finally {
    rl.close();
    stdout.write('\n');
  }
}
