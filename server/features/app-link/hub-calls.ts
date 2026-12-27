/**
 * P.18, the app's half (2026-11-17 Q10): what the
 * hub asks over the link runs at the mode the hub asked, not held to this machine's person ceiling (Auto-edit, since
 * the local person holds no mode grant by default). The hub only relays what its P.24 gate admitted (the people it
 * permits, today a platform admin), so a request frame that reached this app is admitted.
 *
 * How: every in-process call the link makes on this app's own API (./remote.ts › localApi, ./events.ts › turnEvents)
 * carries `hubCallHeaders`: a header holding a secret made at random by this process, which never leaves it (no
 * file, no log, no answer). This module's `enrichPrincipal` hook adds the two mode grants (`code.mode.auto`,
 * `code.mode.bypass`) to the principal of a request carrying it, compared in constant time. A caller holding only the
 * launch token (anything else on this machine) cannot make one. Nothing else is widened: the machine's and the
 * project's own settings still apply, the sandbox above all (LOCAL_SANDBOX, optional and on by default:
 * ../sessions/local-sandbox.ts), and a hidden project is still out of reach (./remote.ts). The person's own turns on
 * this machine keep their ceiling.
 *
 * The same header gives the link's calls a rate-limit bucket of their own (`hubCallBucket`, 2026-11-23): before, they
 * counted against 127.0.0.1's per-IP limit, which every browser reaching the LAN page shared, so a busy link answered
 * the person's own page "Too many requests" (and a busy page would have refused the hub).
 *
 * Accounts phase 4b: a call also says which link asked (`hubCallHeaders(linkId)`, read only beside the secret), and
 * each link counts in a bucket of its own: one busy hub never makes another's calls "Too many requests".
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Principal } from '../../core/auth/principal.ts';
import { PERSON_GRANTABLE, type ServerPermission } from '../../core/auth/permissions.ts';
import type { AppServices, RateLimitPlacement } from '../../core/module.ts';
import { appLinkSeams } from './seams.ts';

const HUB_CALL_HEADER = 'x-cuck-hub-call';
/** Which link's hub asked (4b; trusted only on a request that carries the secret). */
const HUB_LINK_HEADER = 'x-cuck-hub-link';
/** The first link's id (./repo.ts › LINK_ROW_ID): a call that names none is its. */
const FIRST_LINK = 'link';
/** This process's secret: only the link's in-process calls carry it. */
const SECRET = randomBytes(32).toString('hex');

/** The headers the link's in-process calls on this app's API carry (never sent anywhere else), with the asking link. */
export const hubCallHeaders = (linkId: string = FIRST_LINK): Readonly<Record<string, string>> => ({
  [HUB_CALL_HEADER]: SECRET,
  [HUB_LINK_HEADER]: linkId,
});

/** The link whose hub made `request`, when it is one of the link's own calls (else null: a header alone says nothing). */
export function hubCallLink(request: Pick<FastifyRequest, 'headers'>): string | null {
  if (!isHubCall(request)) return null;
  const value = request.headers[HUB_LINK_HEADER];
  return typeof value === 'string' && value !== '' ? value : FIRST_LINK;
}

/** Whether `request` is one of the link's own in-process calls (the hub asked it). */
export function isHubCall(request: Pick<FastifyRequest, 'headers'>): boolean {
  const value = request.headers[HUB_CALL_HEADER];
  if (typeof value !== 'string' || value.length !== SECRET.length) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(SECRET));
}

/**
 * The app-link module's `enrichPrincipal` hook: a request the hub made through the link carries the mode grants, so a
 * hub-started session runs at the mode the hub asked (`auto`, `bypass`). Any other request is left as it is.
 */
export function enrichHubCall(
  principal: Principal,
  _services: AppServices,
  request: Pick<FastifyRequest, 'headers'>,
): Promise<Principal> {
  if (!isHubCall(request) || !appLinkSeams.hubModes()) return Promise.resolve(principal);
  const permissions = new Set<ServerPermission>(principal.server?.permissions ?? []);
  for (const grant of PERSON_GRANTABLE) permissions.add(grant);
  // Only the mode grants widen: the rest of the server context (the admin flag) stays as the person has it.
  return Promise.resolve({ ...principal, server: { ...principal.server, permissions } });
}

/** The link's bucket allows this many times the per-client limit: a runaway relay still stops, no page starves. */
export const LINK_RATE_FACTOR = 10;

/**
 * The app-link module's `rateLimitBucket` hook: the link's own in-process calls count in the `app-link` bucket (one
 * key, the link), never in a client's. Nothing a client sends can reach it: the header's secret never leaves this
 * process.
 */
export function hubCallBucket(
  request: Pick<FastifyRequest, 'headers'>,
  services: AppServices,
): RateLimitPlacement | null {
  const linkId = appLinkSeams.linkRateBucket() ? hubCallLink(request) : null;
  if (linkId === null) return null;
  // The first link keeps the key it always had; another link counts apart.
  const key = linkId === FIRST_LINK ? 'hub-link' : `hub-link:${linkId}`;
  return { bucket: 'app-link', key, limit: services.config.RATE_LIMIT_PER_MINUTE * LINK_RATE_FACTOR };
}
