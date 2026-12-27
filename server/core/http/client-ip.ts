/**
 * Whose request it is, for counting (rate limits, lockouts): the client's address, also when it came through one of
 * this app's own forwarders (the LAN page and preview origin, core/lan/gateway.ts and preview.ts, and the worker
 * gateway, features/machines/gateway.ts), which reach the engine on loopback.
 *
 * Before 2026-11-23 every request through them reached the engine from 127.0.0.1, so every browser on the network,
 * and the hub link's in-process calls, shared ONE per-IP bucket. Now:
 *  - TRUST_PROXY (a reverse proxy in front): Fastify's `request.ip`, from X-Forwarded-For, as before;
 *  - otherwise a request from a LOOPBACK peer that carries X-Forwarded-For AND this process's forwarder mark
 *    (`forwardedFor`, a secret made at random here that never leaves the process) counts as the address the forwarder
 *    named. A loopback peer without the mark (`ssh -L`, socat, another proxy on this machine passing a client's header
 *    through) counts as itself: it cannot pick a fresh bucket per request. Such a proxy needs TRUST_PROXY;
 *  - a request from any other peer counts as that peer: X-Forwarded-For from the network is never believed.
 *
 * Only the count's key changes: authentication's loopback checks read the socket itself, never this.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isLoopbackPeer } from '../lan/network.ts';

const FORWARDED_MARK = 'x-cuck-forwarded-by';
/** This process's forwarder mark: only its own forwarders set it (they drop any `x-cuck-*` a client sent). */
const MARK = randomBytes(32).toString('hex');

/** The headers one of this process's forwarders adds for the client at `peer` (nothing when it is unknown). */
export function forwardedFor(peer: string | undefined): IncomingHttpHeaders {
  return peer === undefined ? {} : { 'x-forwarded-for': peer, [FORWARDED_MARK]: MARK };
}

/**
 * The person the LAN page signed in (accounts phase 2): its forwarder (core/lan/gateway.ts) names them with this
 * header and this process's mark; the gateway drops any `x-cuck-*` a client sent, and the engine believes the header
 * only with the mark (`forwardedPersonOf`), so no client can name a person.
 */
const PERSON_HEADER = 'x-cuck-signed-in';
/**
 * Which of the person's sign-ins it is (accounts phase 2c): its key, the SHA-256 the sign-in is stored under (never the
 * cookie's token), so a person changing their own password keeps the page they did it from and ends the others.
 */
const SIGN_IN_HEADER = 'x-cuck-sign-in';

/** The headers one of this process's forwarders adds for the person signed in there (and that sign-in's key). */
export function forwardedPerson(userId: string, signIn?: string): IncomingHttpHeaders {
  return {
    [PERSON_HEADER]: userId,
    ...(signIn === undefined ? {} : { [SIGN_IN_HEADER]: signIn }),
    [FORWARDED_MARK]: MARK,
  };
}

/**
 * An AutoHUB person whom no person of this app is yet (accounts phase 4a, link 2.11): the page door
 * (features/app-link/page-door.ts) names them with this header and this process's mark INSTEAD of a person, so the
 * engine answers them its welcome only (features/app-link/hub-welcome.ts) and every other route 401
 * (features/auth/local.ts › `requestPrincipal`). Their link, their id at that hub, their name and email there, as
 * base64url JSON (a name is any text; a header value is not).
 */
const HUB_VIEWER_HEADER = 'x-cuck-hub-viewer';
const HUB_VIEWER_MAX = 2_048;

export interface ForwardedHubViewer {
  readonly linkId: string;
  readonly subject: string;
  readonly name: string;
  readonly email: string | null;
}

/** The headers the page door adds for a hub viewer no person is mapped to (never with `forwardedPerson`). */
export function forwardedHubViewer(viewer: ForwardedHubViewer): IncomingHttpHeaders {
  const { linkId, subject, name, email } = viewer;
  const value = Buffer.from(JSON.stringify({ linkId, subject, name, email })).toString('base64url');
  return { [HUB_VIEWER_HEADER]: value, [FORWARDED_MARK]: MARK };
}

/**
 * Whether this process's own page door named a hub viewer at all, readable or not (the mark and the header): such a
 * request is nobody but the welcome's, so a value the engine cannot read fails closed instead of naming nobody, which
 * would mean the admin (features/auth/local.ts › `requestPrincipal`).
 */
export function namesHubViewer(headers: IncomingHttpHeaders): boolean {
  return marked(headers) && headers[HUB_VIEWER_HEADER] !== undefined;
}

/** The hub viewer this process's own page door named, or null (without this process's mark it names nobody). */
export function forwardedHubViewerOf(headers: IncomingHttpHeaders): ForwardedHubViewer | null {
  if (!marked(headers)) return null;
  const value = headers[HUB_VIEWER_HEADER];
  if (typeof value !== 'string' || value === '' || value.length > HUB_VIEWER_MAX) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { linkId, subject, name, email } = parsed as Record<string, unknown>;
  if (typeof linkId !== 'string' || linkId === '' || typeof subject !== 'string' || subject === '') return null;
  if (typeof name !== 'string' || (email !== null && typeof email !== 'string')) return null;
  return { linkId, subject, name, email };
}

/**
 * The organisation a device chose (accounts phase 2d): the ONE `x-cuck-*` header a client's request keeps through this
 * app's forwarders (the LAN page, core/lan/gateway.ts; the AutoHUB page door, features/app-link/page-door.ts). It
 * grants nothing: the engine honours it only for a member of that organisation (core/auth/person.ts › `principalFor`),
 * anyone else's request is in their personal one.
 */
export const ACCOUNT_HEADER = 'x-cuck-account';

/**
 * Whether a client's header crosses one of this app's forwarders to the engine: never an `x-cuck-*` but
 * ACCOUNT_HEADER, never an X-Forwarded-* (the forwarder sets its own, with this process's mark).
 */
export function crossesForwarder(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === ACCOUNT_HEADER || (!lower.startsWith('x-cuck-') && !lower.startsWith('x-forwarded'));
}

/** The key of the sign-in this process's own forwarder named with the person, or null. */
export function forwardedSignInOf(headers: IncomingHttpHeaders): string | null {
  if (forwardedPersonOf(headers) === null) return null;
  const value = headers[SIGN_IN_HEADER];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The person this process's own forwarder named, or null (the header without this process's mark names nobody). */
export function forwardedPersonOf(headers: IncomingHttpHeaders): string | null {
  if (!marked(headers)) return null;
  const value = headers[PERSON_HEADER];
  return typeof value === 'string' && value !== '' ? value : null;
}

function marked(headers: IncomingHttpHeaders): boolean {
  const value = headers[FORWARDED_MARK];
  if (typeof value !== 'string' || value.length !== MARK.length) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(MARK));
}

/** The rightmost address of an X-Forwarded-For header (the last hop's word), or null. */
function lastForwarded(header: IncomingHttpHeaders['x-forwarded-for']): string | null {
  const value = Array.isArray(header) ? header.at(-1) : header;
  const last = value?.split(',').at(-1)?.trim();
  return last === undefined || last === '' ? null : last;
}

/**
 * The client a request counts as. `direct`: the socket's peer; `ip`: Fastify's `request.ip` (what TRUST_PROXY
 * computed); `headers`: the request's headers.
 */
export function clientKeyOf(
  direct: string | undefined,
  ip: string,
  headers: IncomingHttpHeaders,
  trustProxy: boolean,
): string {
  if (trustProxy) return ip;
  if (!isLoopbackPeer(direct) || !marked(headers)) return ip;
  return lastForwarded(headers['x-forwarded-for']) ?? ip;
}

/** The same for a Fastify request (its socket, its `ip`, its headers). */
export function requestClientKey(
  request: {
    readonly ip: string;
    readonly headers: IncomingHttpHeaders;
    readonly raw: { readonly socket: { readonly remoteAddress?: string | undefined } };
  },
  trustProxy: boolean,
): string {
  return clientKeyOf(request.raw.socket.remoteAddress, request.ip, request.headers, trustProxy);
}
