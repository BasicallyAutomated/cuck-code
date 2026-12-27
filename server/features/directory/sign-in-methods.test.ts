/**
 * A person's sign-in methods (accounts phase 4a; ./service.ts › signInMethodsOf, unlinkOwnAutohub; ./module.ts ›
 * changeOwnPassword): their own to read; an AutoHUB link removed only while another way in remains; a first password
 * set without a current one ONLY by a person who has none, after which the LAN page signs them in by email and the
 * current one is required again; the admins' list says how each person signs in, nobody else's does. On the real
 * engine behind the real page door (../app-link/testing/hosted-page.ts) and a real LAN gateway in front of it.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  DirectoryPerson,
  DirectoryPersonList,
  GetHubWelcomeResult,
  Session,
  SignInMethods,
} from '../../../src/api/contract/index.ts';
import { readAdminAccount } from '../../core/auth/admin-account.ts';
import { personAccountSource } from '../../core/auth/person-accounts.ts';
import { createGateway, type Gateway } from '../../core/lan/gateway.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { hostedPage, insertLink, pageTag, type HostedPage } from '../app-link/testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { displayName: 'Owner', email: 'owner@example.com', password: 'the owner password' };
const METHODS = '/v1/directory/me/sign-in-methods';
const UNLINK = '/v1/directory/me/autohub-links/link';
const OWN_PASSWORD = '/v1/directory/me/password';

const sessionOf = (answer: { readonly body: string }): Session => JSON.parse(answer.body) as Session;
const methodsOf = (answer: { readonly body: string }): SignInMethods => JSON.parse(answer.body) as SignInMethods;
const welcomeOf = (answer: { readonly body: string }): GetHubWelcomeResult =>
  JSON.parse(answer.body) as GetHubWelcomeResult;

describe("a person's sign-in methods (accounts phase 4a)", () => {
  let t: TestServer;
  let page: HostedPage;
  let lan: Gateway;
  let lanBase: string;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  const nina = pageTag({ subject: 'hub-nina', name: 'Nina', email: 'nina@example.com' });
  let ninaId = '';

  /** Signs in on the LAN page by email; the person the page then is, or the status it refused with. */
  const lanSignIn = async (email: string, password: string): Promise<string | number> => {
    const signIn = await fetch(`${lanBase}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (signIn.status !== 204) return signIn.status;
    const cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const session = await fetch(`${lanBase}/v1/auth/session`, { headers: { cookie } });
    return ((await session.json()) as Session).user.id;
  };

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', { headers: bearer, body: OWNER });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    await insertLink(t, '2.11', 'Homelab Hub');
    page = await hostedPage(t, TOKEN);
    const address = t.built.app.server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    lan = createGateway({
      engineUrl: `http://127.0.0.1:${String(port)}`,
      engineToken: TOKEN,
      passwordHash: () => null,
      appName: 'Acme Code',
      account: () => readAdminAccount(t.handle.db),
      people: personAccountSource(t.handle.db, { ttlMs: 0 }),
    });
    lanBase = `http://127.0.0.1:${String(await lan.listen('127.0.0.1', 0))}`;
    const made = await page.call(nina, 'POST', '/v1/auth/hub-welcome', { mode: 'create' });
    expect(made.status, made.body).toBe(200);
    ninaId = sessionOf(made).user.id;
  });
  afterAll(async () => {
    page.close();
    await lan.close();
    await t.close();
  });

  it('a person made at the welcome has no password and one AutoHUB link; the last way in stays', async () => {
    const methods = await page.call(nina, 'GET', METHODS);
    expect(methods.status, methods.body).toBe(200);
    const got = methodsOf(methods);
    expect(got.password).toBe(false);
    expect(got.autohub.map(({ linkedAt: _at, ...link }) => link)).toEqual([
      { linkId: 'link', hubName: 'Homelab Hub', origin: 'created' },
    ]);
    expect(Number.isNaN(Date.parse(got.autohub[0]?.linkedAt ?? ''))).toBe(false);
    const refused = await page.call(nina, 'DELETE', UNLINK);
    expect(refused.status, refused.body).toBe(409);
    expect(methodsOf(await page.call(nina, 'GET', METHODS)).autohub).toHaveLength(1);
    expect(sessionOf(await page.call(nina, 'GET', '/v1/auth/session')).user.id).toBe(ninaId);
    // A link they do not have: 404.
    expect((await page.call(nina, 'DELETE', '/v1/directory/me/autohub-links/other')).status).toBe(404);
  });

  it('a first password needs no current one; then the LAN page signs them in, and the current one is required', async () => {
    expect(await lanSignIn('nina@example.com', 'nina first password')).toBe(401);
    const first = await page.call(nina, 'POST', OWN_PASSWORD, { password: 'nina first password' });
    expect(first.status, first.body).toBe(200);
    expect(methodsOf(await page.call(nina, 'GET', METHODS)).password).toBe(true);
    expect(await lanSignIn('Nina@Example.com', 'nina first password')).toBe(ninaId);
    // From now on the current password comes first, as for everyone with one.
    for (const body of [
      { password: 'nina second password' },
      { current: 'not my password', password: 'nina second password' },
    ]) {
      expect((await page.call(nina, 'POST', OWN_PASSWORD, body)).status).toBe(403);
    }
    expect(await lanSignIn('nina@example.com', 'nina second password')).toBe(401);
    const second = await page.call(nina, 'POST', OWN_PASSWORD, {
      current: 'nina first password',
      password: 'nina second password',
    });
    expect(second.status, second.body).toBe(200);
    expect(await lanSignIn('nina@example.com', 'nina second password')).toBe(ninaId);
  });

  it('with a password, the link may go; the page is then a hub viewer again', async () => {
    const unlinked = await page.call(nina, 'DELETE', UNLINK);
    expect(unlinked.status, unlinked.body).toBe(200);
    expect(methodsOf(unlinked)).toEqual({ password: true, autohub: [] });
    const session = await page.call(nina, 'GET', '/v1/auth/session');
    expect(session).toEqual({ status: 401, body: JSON.stringify({ error: 'hub-welcome-required' }) });
    // Their hub address is their account's now: only linking it again works.
    expect(welcomeOf(await page.call(nina, 'GET', '/v1/auth/hub-welcome'))).toMatchObject({
      required: true,
      addressTaken: true,
    });
    const events = await t.request('GET', '/v1/admin/audit?limit=50&action=account.hubUnlinked', { headers: bearer });
    expect(events.json<{ data: { targetId: string }[] }>().data.map((event) => event.targetId)).toContain(ninaId);
    const again = await page.call(nina, 'POST', '/v1/auth/hub-welcome', {
      mode: 'link',
      email: 'nina@example.com',
      password: 'nina second password',
    });
    expect(again.status, again.body).toBe(200);
    expect(methodsOf(await page.call(nina, 'GET', METHODS)).autohub).toMatchObject([{ origin: 'linked' }]);
  });

  it('the current password is still required from a person who has one', async () => {
    const made = await t.request('POST', '/v1/directory/people', {
      headers: bearer,
      body: { displayName: 'Omar', email: 'omar@example.com', password: 'omar password one' },
    });
    const omar = made.json<DirectoryPerson>().id;
    const as = { headers: { ...personHeaders(omar), ...bearer } };
    const without = await t.request('POST', OWN_PASSWORD, { ...as, body: { password: 'omar password two' } });
    expect(without.statusCode).toBe(403);
    expect(await lanSignIn('omar@example.com', 'omar password one')).toBe(omar);
    expect(await lanSignIn('omar@example.com', 'omar password two')).toBe(401);
    expect((await t.request('GET', METHODS, as)).json()).toEqual({ password: true, autohub: [] });
  });

  it("the admins' list says how each person signs in; nobody else's list does, and methods are one's own", async () => {
    const list = await t.request('GET', '/v1/directory/people', { headers: bearer });
    const people = list.json<DirectoryPersonList>().people;
    expect(people.find((person) => person.id === ninaId)?.signIn).toEqual({ password: true, autohubLinks: 1 });
    expect(people.find((person) => person.email === OWNER.email)?.signIn).toEqual({ password: true, autohubLinks: 0 });
    expect(JSON.stringify(people)).not.toMatch(/argon2|password_hash/);
    // The owner of a shared organisation sees the people (to pick members), not how they sign in.
    const team = await addOrg(t.handle.db, 'Team');
    const runner = await addPerson(t.handle.db, { orgs: [{ orgId: team, role: 'owner' }] });
    const theirs = await t.request('GET', '/v1/directory/people', { headers: { ...personHeaders(runner), ...bearer } });
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json<DirectoryPersonList>().people.every((person) => person.signIn === undefined)).toBe(true);
    // A member reads their own methods only: there is no way to name another person's.
    const member = await addPerson(t.handle.db, { orgs: [{ orgId: team, role: 'member' }] });
    const own = await t.request('GET', METHODS, { headers: { ...personHeaders(member), ...bearer } });
    expect(own.json()).toEqual({ password: false, autohub: [] });
    expect(
      (
        await t.request('GET', `${METHODS}?userId=${ninaId}`, { headers: { ...personHeaders(member), ...bearer } })
      ).json(),
    ).toEqual({
      password: false,
      autohub: [],
    });
    expect(
      (await t.request('GET', `/v1/directory/people/${ninaId}/sign-in-methods`, { headers: bearer })).statusCode,
    ).toBe(404);
  });
});

describe('before first-run onboarding (accounts phase 4a)', () => {
  it("the owner's first password is still the set-up's, never changeOwnPassword's", async () => {
    const t = await testServer({ LOCAL_TOKEN: TOKEN });
    try {
      const answer = await t.request('POST', OWN_PASSWORD, {
        headers: { authorization: `Bearer ${TOKEN}` },
        body: { password: 'a password at last' },
      });
      expect(answer.statusCode, answer.body).toBe(409);
      expect(
        (await t.request('GET', '/v1/auth/onboarding', { headers: { authorization: `Bearer ${TOKEN}` } })).json(),
      ).toEqual({
        required: true,
      });
    } finally {
      await t.close();
    }
  });
});
