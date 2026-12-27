/**
 * Local mode's identity (A1.2) and its guard (A1.3), with people since accounts phase 2 (2026-12-02). A request
 * is the person the LAN page signed in, or the AutoHUB page door names (link 2.11: the app person the hub's viewer is
 * mapped to, else the person who paired the link), named by that forwarder (`x-cuck-signed-in` with this process's
 * mark, core/http/client-ip.ts › `forwardedPersonOf`); every other caller holding the launch token (the desktop window,
 * the CLI) is the first person, this app's admin (LOCAL_USER_ID). The organisation is the one the device chose
 * (`x-cuck-account`) when the person is a member of it (core/auth/person.ts › `principalFor`).
 *
 * The guard, which is what stands where row-level security stands on the old hosted database:
 *  - nothing a client sends can name a person: the person header counts only with the forwarder's mark, which never
 *    leaves this process; an unknown or disabled person is refused (401);
 *  - (accounts phase 4a) an AutoHUB person no person is mapped to yet, whom the page door names as a hub viewer
 *    (`namesHubViewer`, with the mark, readable or not), is NOBODY here: no principal (401), never the admin by
 *    default. Only the welcome answers them (features/app-link/hub-welcome.ts);
 *  - the Host header must be a loopback name (a web page on another origin reaching 127.0.0.1 through DNS
 *    rebinding carries its own host name and is refused);
 *  - when LOCAL_TOKEN is set (always, when the engine listens on a port: core/server.ts refuses to start without
 *    it), the request must carry `Authorization: Bearer <LOCAL_TOKEN>`, compared in constant time. The desktop app
 *    and the CLI mint it per launch (docs/architecture/local-mode.md).
 *
 * An admin holds the Auto mode grant (`code.mode.auto`); `code.mode.bypass` is held by nobody by default here too
 * (DESIGN § Permission modes). Organisation permissions are the person's role's there.
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Session } from '../../../src/api/contract/index.ts';
import {
  completeOnboardingRequestSchema,
  getOnboardingResultSchema,
  sessionSchema,
} from '../../../src/api/worker/http/auth.ts';
import { principalFor, type PrincipalOptions } from '../../core/auth/person.ts';
import {
  isServerAdmin,
  LOCAL_ORG_ID,
  LOCAL_SESSION_ID,
  LOCAL_USER_ID,
  type Principal,
} from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { ACCOUNT_HEADER, forwardedPersonOf, namesHubViewer, requestClientKey } from '../../core/http/client-ip.ts';
import { signedIn, type RouteRateLimit } from '../../core/http/routes.ts';
import { isLoopbackPeer } from '../../core/lan/network.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { completeOnboarding, onboardingState } from './onboarding.ts';

// The one person's ids live in core since L.12 (core/auth/principal.ts); re-exported for the modules importing them here.
export { LOCAL_ORG_ID, LOCAL_SESSION_ID, LOCAL_USER_ID };

/**
 * Which person a request is, and how their principal is built (a proof swaps either for a mutant; production never
 * does).
 */
export interface LocalIdentitySeams {
  personOf(headers: FastifyRequest['headers']): string;
  principalOf(db: Kysely<CoreTables>, userId: string, now: Date, options: PrincipalOptions): Promise<Principal | null>;
}
const realSeams = (): LocalIdentitySeams => ({
  personOf: (headers) => forwardedPersonOf(headers) ?? LOCAL_USER_ID,
  principalOf: principalFor,
});
export const localIdentitySeams: LocalIdentitySeams = realSeams();
export function resetLocalIdentitySeams(): void {
  Object.assign(localIdentitySeams, realSeams());
}

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const BEARER = /^Bearer (\S{20,400})$/;

/** Whether the request passes the guard's transport checks (loopback Host, the launch token when one is set). */
export function localRequestAllowed(headers: FastifyRequest['headers'], token: string | undefined): boolean {
  if (!LOOPBACK_HOST.test(headers.host ?? '')) return false;
  if (token === undefined) return true;
  const presented = BEARER.exec(headers.authorization ?? '')?.[1];
  if (presented === undefined) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The first person, this app's admin, in their personal organisation: who system work acts as (a job, the hub link,
 * a machine's attach). Never null: the first person is seeded and cannot be removed or disabled.
 */
export async function localPrincipal(db: Kysely<CoreTables>, now: Date): Promise<Principal> {
  const principal = await principalFor(db, LOCAL_USER_ID, now);
  if (principal === null) throw new Error("the app's first person is missing or disabled");
  return principal;
}

/**
 * The organisation a device chose (`x-cuck-account`, which the LAN page and the AutoHUB page door let through, and the
 * realtime socket takes from its URL as `?account=`: ../realtime/hub.ts › `upgradeHeaders`), when it sent one.
 */
function accountOf(headers: FastifyRequest['headers']): string | null {
  const value = headers[ACCOUNT_HEADER];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The person a request is (this module's header): the person a forwarder of this process named, else the admin; in
 * the organisation the device chose when they belong to it. Null for an unknown or disabled person, and for a hub
 * viewer no person is mapped to (401).
 */
export function requestPrincipal(
  db: Kysely<CoreTables>,
  now: Date,
  headers: FastifyRequest['headers'],
): Promise<Principal | null> {
  // Checked before the person: "no person named" would otherwise mean the admin.
  if (namesHubViewer(headers)) return Promise.resolve(null);
  return localIdentitySeams.principalOf(db, localIdentitySeams.personOf(headers), now, { orgId: accountOf(headers) });
}

/** Onboarding tries per client address: enough for typos, too few to matter for anything automated. */
const ONBOARDING_LIMIT: RouteRateLimit = { bucket: 'auth.onboarding', limit: 10, windowSeconds: 600 };

/** How far ahead the local session says it ends: it never does, the app is just told "not soon". */
const LOCAL_SESSION_DAYS = 30;

/**
 * The session the app's auth guard asks for (`GET /v1/auth/session`), answered for the one person of this machine.
 * There is no sign-in to reach: a request that passed the guard is that person (one that did not was refused with
 * 401 before this runs: a foreign Host, no token or a wrong one).
 */
export function localSession(principal: Principal, now: Date): Session {
  return {
    user: {
      id: principal.userId,
      displayName: principal.displayName,
      email: principal.email,
      emailVerified: principal.emailVerified,
      // This app's admins see Settings › People and may make organisations (accounts phase 2f); the engine still
      // checks every such request itself.
      admin: isServerAdmin(principal),
    },
    expiresAt: new Date(now.getTime() + LOCAL_SESSION_DAYS * 86_400_000).toISOString(),
  };
}

export const localIdentityModule = defineModule({
  id: 'local',
  migrations: new URL('./local-migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('getSession', { response: sessionSchema.nullable() }, ({ ctx }) =>
      Promise.resolve(localSession(signedIn(ctx), services.now())),
    );
    routes.add('getOnboarding', { response: getOnboardingResultSchema }, ({ ctx }) => onboardingState(ctx.db));
    // Any door may onboard (2026-12-01; see ./onboarding.ts): the first to finish becomes the admin, once.
    routes.add(
      'completeOnboarding',
      { body: completeOnboardingRequestSchema, response: sessionSchema, rateLimit: ONBOARDING_LIMIT },
      async ({ body, ctx }) => {
        const now = services.now();
        await completeOnboarding(ctx.db, now, body);
        const admin = await localPrincipal(ctx.db, now);
        const address = requestClientKey(ctx.request, services.config.TRUST_PROXY);
        await services.hooks.recordAudit(ctx.db, {
          orgId: LOCAL_ORG_ID,
          action: 'account.adminCreated',
          actorId: admin.userId,
          actorName: admin.displayName,
          targetKind: 'member',
          targetId: admin.userId,
          targetLabel: admin.email,
          ipAddress: address,
          details: { from: isLoopbackPeer(address) ? 'this-machine' : 'network' },
        });
        return localSession(admin, now);
      },
    );
  },
  hooks: {
    async authenticate(request: FastifyRequest, services: AppServices) {
      if (!localRequestAllowed(request.headers, services.config.LOCAL_TOKEN)) return null;
      return requestPrincipal(services.db, services.now(), request.headers);
    },
  },
});
