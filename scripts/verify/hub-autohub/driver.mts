/**
 * verify-hub-pairing's AutoHUB leg, the AutoHUB side (ledger P.1): runs INSIDE an AutoHUB checkout (its imports are
 * AutoHUB's: ./run.sh copies it to apps/server/src/scripts/ there, untracked, and runs it with that tree's tsx), next
 * to a BOOTED AutoHUB server whose OpenID Connect provider (H.1) is on. It is not part of this repo's typecheck.
 *
 *  1. Registers a confidential sign-in client for the server under test (redirect `https://code.test/hub-sign-in`),
 *     the way a platform admin does at Admin › Platform › Sign-in provider (OidcClientService.create).
 *  2. Makes a person in the default business with a live session (verify-oidc's own `makeActor`).
 *  3. Plays that person's browser on a loopback port: POST /approve {authorizationUrl} follows the server under
 *     test's authorization URL to the BOOTED server's /api/oidc/authorize, keeps the `__Host-oidc_authz` cookie, opens
 *     the consent screen and presses Continue through the real tRPC procedures, and answers the redirect the
 *     provider sends back (code, state, iss).
 *  4. Writes the fixture the server-under-test side reads (CC_HUB_FIXTURE): issuer, the booted origin, the client, the
 *     person's subject and businesses, the browser's URL. Then serves until killed.
 *
 * Env: AH_ORIGIN (the booted server, http://127.0.0.1:<port>), PUBLIC_BASE_URL (the issuer, https), CC_HUB_FIXTURE,
 * plus the tree's own .env (DATABASE_URL names the lane's ah_ database; the JWT keys the booted server uses).
 */
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';

const { prisma: raw } = await import('@autohub/db');
const { ServiceContainer } = await import('../core/container');
const { createBusinessFilterExtension } = await import('../core/prisma/businessFilterExtension');
const { createEncryptionExtension } = await import('../core/prisma/encryptionMiddleware');
const { CryptoService } = await import('../core/services/CryptoService');
const { OIDC_AUTHZ_COOKIE } = await import('../core/services/oidc/constants');
const { BUSINESS, makeActor } = await import('./verify-oidc.harness');

const origin = process.env.AH_ORIGIN ?? '';
const issuer = process.env.PUBLIC_BASE_URL ?? '';
const fixturePath = process.env.CC_HUB_FIXTURE ?? '';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !issuer.startsWith('https://') || fixturePath === '') {
  throw new Error('driver: AH_ORIGIN (loopback), PUBLIC_BASE_URL (https) and CC_HUB_FIXTURE are required');
}
if (!/\/(ah_[a-z0-9_]+)(\?|$)/.test(process.env.DATABASE_URL ?? ''))
  throw new Error('driver: DATABASE_URL must name an ah_ lane database');

const REDIRECT = 'https://code.test/hub-sign-in';
const prisma = raw
  .$extends(createEncryptionExtension(new CryptoService()))
  .$extends(createBusinessFilterExtension()) as unknown as typeof raw;
const services = new ServiceContainer(prisma, pino({ level: 'fatal' }));
const scopes = ['openid', 'profile', 'email', 'businesses'];
const created = await services.oidcClients.create({
  name: `verify-hub-pairing ${new Date().toISOString()}`,
  redirectUris: [REDIRECT],
  accessUrlId: null,
  allowGuests: false,
  allowedScopes: scopes,
  confidential: true,
  createdByPersonId: null,
});
type Actor = Awaited<ReturnType<typeof makeActor>>;
const actor: Actor = await makeActor({ services } as Parameters<typeof makeActor>[0], 'HubPairing', 'example.com');
const business = await raw.business.findUniqueOrThrow({
  where: { id: BUSINESS },
  select: { id: true, slug: true, name: true },
});

/** The person's browser: authorize → consent → Continue, against the booted server. */
async function approve(authorizationUrl: string): Promise<string> {
  const url = new URL(authorizationUrl);
  if (url.origin !== issuer) throw new Error(`not this provider: ${url.origin}`);
  const visit = await fetch(`${origin}${url.pathname}${url.search}`, { redirect: 'manual' });
  const location = visit.headers.get('location') ?? '';
  const cookie =
    (visit.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(`${OIDC_AUTHZ_COOKIE}=`))?.split(';')[0] ?? '';
  const requestId = location.startsWith(`${issuer}/oidc/consent`) ? new URL(location).searchParams.get('req') : null;
  if (requestId === null || cookie === '')
    throw new Error(`authorize answered ${visit.status} ${location || (await visit.text())}`);
  const headers = { authorization: `Bearer ${actor.token}`, cookie, 'content-type': 'application/json' };
  const screen = await fetch(
    `${origin}/trpc/oidc.getAuthorizationRequest?input=${encodeURIComponent(JSON.stringify({ json: { requestId } }))}`,
    { headers },
  );
  const shown = (await screen.json()) as { result?: { data?: { json?: { status?: string } } } };
  if (shown.result?.data?.json?.status !== 'ready') throw new Error(`consent screen: ${JSON.stringify(shown)}`);
  const decided = await fetch(`${origin}/trpc/oidc.decide`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ json: { requestId, approve: true } }),
  });
  const body = (await decided.json()) as { result?: { data?: { json?: { redirectTo?: string } } } };
  const redirectTo = body.result?.data?.json?.redirectTo;
  if (redirectTo === undefined) throw new Error(`decide: ${JSON.stringify(body)}`);
  return redirectTo;
}

const browser = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
  });
  request.on('end', () => {
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (request.method !== 'POST' || request.url !== '/approve') {
      send(404, { error: 'not_found' });
      return;
    }
    const { authorizationUrl } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { authorizationUrl: string };
    approve(authorizationUrl).then(
      (redirectTo) => {
        send(200, { redirectTo });
      },
      (error: unknown) => {
        send(500, { error: error instanceof Error ? error.message : String(error) });
      },
    );
  });
});
await new Promise<void>((resolve) => {
  browser.listen(0, '127.0.0.1', resolve);
});
const port = (browser.address() as AddressInfo).port;
writeFileSync(
  fixturePath,
  JSON.stringify({
    issuer,
    origin,
    clientId: created.client.clientId,
    clientSecret: created.secret,
    redirectUri: REDIRECT,
    person: { sub: actor.personId, email: actor.email, businesses: [business] },
    browser: `http://127.0.0.1:${String(port)}`,
  }),
  { mode: 0o600 },
);
console.log(`driver: ready (client ${created.client.clientId}, person ${actor.personId}, browser :${String(port)})`);
