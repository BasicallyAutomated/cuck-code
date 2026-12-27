/**
 * The welcome inside AutoHUB (accounts phase 4a, 2026-12-04; ./hub-welcome.ts): an AutoHUB person who is nobody
 * here yet makes a new password-less account, or links one they have by its email and password; never an account
 * merged by email. On the real engine behind the real page door and identity (./testing/hosted-page.ts).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DirectoryPerson, GetHubWelcomeResult, Session } from '../../../src/api/contract/index.ts';
import { personAccountSource } from '../../core/auth/person-accounts.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedHubViewer } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { disablePerson } from '../../test/people.ts';
import { findHubPerson } from './hub-people.ts';
import { hostedPage, insertLink, pageTag, type HostedPage } from './testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { email: 'owner@example.com', password: 'the owner password' };
const WELCOME = '/v1/auth/hub-welcome';

const sessionOf = (answer: { body: string }): Session => JSON.parse(answer.body) as Session;
const welcomeOf = (answer: { body: string }): GetHubWelcomeResult => JSON.parse(answer.body) as GetHubWelcomeResult;

describe('the welcome inside AutoHUB (accounts phase 4a)', () => {
  let t: TestServer;
  let page: HostedPage;
  const bearer = { authorization: `Bearer ${TOKEN}` };

  /** A person made by the owner, with a password. */
  const person = async (name: string, email: string, password: string): Promise<DirectoryPerson> => {
    const made = await t.request('POST', '/v1/directory/people', {
      headers: bearer,
      body: { displayName: name, email, password },
    });
    expect(made.statusCode, made.body).toBe(200);
    return made.json<DirectoryPerson>();
  };
  const sessionThrough = async (subject: string): Promise<string | null> => {
    const answer = await page.call(pageTag({ subject }), 'GET', '/v1/auth/session');
    return answer.status === 200 ? sessionOf(answer).user.id : null;
  };
  /** The audit entries of `action` about `userId`: who, and what their details say (the log's own rows). */
  const audit = async (action: string, userId: string) => {
    const rows = await sql<{ actor_id: string; target_label: string; details: unknown }>`select actor_id,
      target_label, details from audit_events where action = ${action} and target_id = ${userId}`.execute(t.handle.db);
    return rows.rows.map((row) => ({
      actorId: row.actor_id,
      targetLabel: row.target_label,
      details: typeof row.details === 'string' ? (JSON.parse(row.details) as unknown) : row.details,
    }));
  };

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      headers: bearer,
      body: { displayName: 'Owner', ...OWNER },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    await insertLink(t, '2.11', 'Homelab Hub');
    page = await hostedPage(t, TOKEN);
  });
  afterAll(async () => {
    page.close();
    await t.close();
  });

  it('an AutoHUB person new here is welcomed, and nothing else answers them', async () => {
    const tag = pageTag({ subject: 'hub-new', name: 'Nina New', email: 'nina@example.com' });
    const welcome = await page.call(tag, 'GET', WELCOME);
    expect(welcome.status, welcome.body).toBe(200);
    expect(welcomeOf(welcome)).toEqual({
      required: true,
      hubName: 'Homelab Hub',
      name: 'Nina New',
      email: 'nina@example.com',
      addressTaken: false,
    });
    expect((await page.call(tag, 'GET', '/v1/auth/session')).status).toBe(401);
  });

  it('anyone else is told there is nothing to welcome, and cannot choose', async () => {
    expect((await t.request('GET', WELCOME, { headers: bearer })).json()).toEqual({ required: false });
    // A hub viewer of a 2.10 link is the link's owner: nothing to welcome either.
    expect(welcomeOf(await page.call(pageTag(), 'GET', WELCOME))).toEqual({ required: false });
    const choose = await t.request('POST', WELCOME, { headers: bearer, body: { mode: 'create' } });
    expect(choose.statusCode).toBe(409);
  });

  it('without the launch token, with a wrong one, or from a foreign Host: 401', async () => {
    const viewer = forwardedHubViewer({ linkId: 'link', subject: 'hub-x', name: 'X', email: 'x@example.com' });
    for (const headers of [
      {},
      { authorization: `Bearer ${randomBytes(24).toString('hex')}` },
      { ...bearer, host: 'evil.example' },
      { ...(viewer as Record<string, string>) },
      { ...(viewer as Record<string, string>), host: 'evil.example', ...bearer },
    ]) {
      expect((await t.request('GET', WELCOME, { headers })).statusCode).toBe(401);
      expect((await t.request('POST', WELCOME, { headers, body: { mode: 'create' } })).statusCode).toBe(401);
    }
  });

  it('a viewer of another link is nobody here', async () => {
    const other = forwardedHubViewer({ linkId: 'other', subject: 'hub-x', name: 'X', email: 'x@example.com' });
    const headers = { ...(other as Record<string, string>), ...bearer };
    expect((await t.request('GET', WELCOME, { headers })).statusCode).toBe(401);
    expect((await t.request('POST', WELCOME, { headers, body: { mode: 'create' } })).statusCode).toBe(401);
  });

  it('create: a password-less person with a personal organisation they own, not an admin, mapped', async () => {
    const tag = pageTag({ subject: 'hub-cara', name: '  Cara Created  ', email: 'Cara@Example.com' });
    const made = await page.call(tag, 'POST', WELCOME, { mode: 'create' });
    expect(made.status, made.body).toBe(200);
    const session = sessionOf(made);
    expect(session.user).toMatchObject({ displayName: 'Cara Created', email: 'Cara@Example.com', admin: false });
    const id = session.user.id;
    const row = await sql<{
      password_hash: string | null;
      email_normalized: string;
    }>`select password_hash, email_normalized from users where id = ${id}`.execute(t.handle.db);
    expect(row.rows).toEqual([{ password_hash: null, email_normalized: 'cara@example.com' }]);
    const orgs = await sql<{ role_id: string; personal: boolean; name: string }>`select m.role_id, o.personal, o.name
      from org_members m join orgs o on o.id = m.org_id where m.user_id = ${id}`.execute(t.handle.db);
    expect(orgs.rows).toEqual([{ role_id: 'owner', personal: true, name: 'Cara Created' }]);
    const admins = await sql`select user_id from server_admins where user_id = ${id}`.execute(t.handle.db);
    expect(admins.rows).toEqual([]);
    expect(await findHubPerson(t.handle.db, 'link', 'hub-cara')).toMatchObject({ userId: id, origin: 'created' });
    // From the next request on, the page is them; the LAN page cannot sign them in (no password yet).
    expect(await sessionThrough('hub-cara')).toBe(id);
    expect(welcomeOf(await page.call(tag, 'GET', WELCOME))).toEqual({ required: false });
    expect(await personAccountSource(t.handle.db).byEmail('cara@example.com')).toBeNull();
    expect(await audit('account.hubCreated', id)).toEqual([
      { actorId: id, targetLabel: 'Cara@Example.com', details: { hub: 'Homelab Hub', subject: 'hub-cara' } },
    ]);
    // Choosing again is refused: they are somebody now.
    expect((await page.call(tag, 'POST', WELCOME, { mode: 'create' })).status).toBe(409);
  });

  it('create is refused on an address already here (never merged by email), and with no email', async () => {
    const dana = await person('Dana', 'dana@example.com', 'dana password one');
    const taken = pageTag({ subject: 'hub-dana', name: 'Dana at the hub', email: 'DANA@example.com' });
    expect(welcomeOf(await page.call(taken, 'GET', WELCOME))).toMatchObject({ addressTaken: true });
    const before = await sql<{ n: number }>`select count(*) as n from users`.execute(t.handle.db);
    const refused = await page.call(taken, 'POST', WELCOME, { mode: 'create' });
    expect(refused.status, refused.body).toBe(409);
    const none = pageTag({ subject: 'hub-no-email', name: 'No Email', email: null });
    expect(welcomeOf(await page.call(none, 'GET', WELCOME))).toMatchObject({
      email: null,
      addressTaken: false,
    });
    expect((await page.call(none, 'POST', WELCOME, { mode: 'create' })).status).toBe(409);
    const after = await sql<{ n: number }>`select count(*) as n from users`.execute(t.handle.db);
    expect(after.rows).toEqual(before.rows);
    expect(await findHubPerson(t.handle.db, 'link', 'hub-dana')).toBeUndefined();
    // Linking that account with its password still works.
    const linked = await page.call(taken, 'POST', WELCOME, {
      mode: 'link',
      email: 'dana@example.com',
      password: 'dana password one',
    });
    expect(linked.status, linked.body).toBe(200);
    expect(sessionOf(linked).user.id).toBe(dana.id);
  });

  it("link with the right password maps them (the owner's case: the admin account)", async () => {
    const tag = pageTag({ subject: 'hub-owner', name: 'Alex', email: 'alex@hub.example' });
    // The address in any case, as the LAN page takes it.
    const right = await page.call(tag, 'POST', WELCOME, { mode: 'link', ...OWNER, email: 'OWNER@Example.com' });
    expect(right.status, right.body).toBe(200);
    expect(sessionOf(right).user).toMatchObject({ id: LOCAL_USER_ID, admin: true });
    expect(await findHubPerson(t.handle.db, 'link', 'hub-owner')).toMatchObject({
      userId: LOCAL_USER_ID,
      origin: 'linked',
    });
    expect(await sessionThrough('hub-owner')).toBe(LOCAL_USER_ID);
    const entries = await audit('account.hubLinked', LOCAL_USER_ID);
    expect(entries).toEqual([
      {
        actorId: LOCAL_USER_ID,
        targetLabel: OWNER.email,
        details: { hub: 'Homelab Hub', subject: 'hub-owner' },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(OWNER.password);
  });

  it('a wrong password is refused and counts: five, then the right one waits a minute', async () => {
    const erin = await person('Erin', 'erin@example.com', 'erin password one');
    const tag = pageTag({ subject: 'hub-guesser', email: 'guesser@hub.example' });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await page.call(tag, 'POST', WELCOME, {
        mode: 'link',
        email: attempt % 2 === 0 ? 'erin@example.com' : 'nobody@example.com',
        password: `guess ${String(attempt)}`,
      });
      expect(wrong.status, wrong.body).toBe(403);
    }
    const right = { mode: 'link', email: 'erin@example.com', password: 'erin password one' };
    expect((await page.call(tag, 'POST', WELCOME, right)).status).toBe(429);
    // Another page (another hub person, another address) is not locked out.
    const other = await page.call(pageTag({ subject: 'hub-erin' }), 'POST', WELCOME, right);
    expect(other.status, other.body).toBe(200);
    expect(sessionOf(other).user.id).toBe(erin.id);
    expect(await findHubPerson(t.handle.db, 'link', 'hub-guesser')).toBeUndefined();
    t.advance(61_000);
    // A minute later the guesser may try again (Erin is linked already: 409 now, not 429).
    expect((await page.call(tag, 'POST', WELCOME, right)).status).toBe(409);
  });

  it('refuses a disabled account, an account with no password, and one linked to another hub person', async () => {
    const fay = await person('Fay', 'fay@example.com', 'fay password one');
    await disablePerson(t.handle.db, fay.id, t.now());
    const asFay = { mode: 'link', email: 'fay@example.com', password: 'fay password one' };
    expect((await page.call(pageTag({ subject: 'hub-fay' }), 'POST', WELCOME, asFay)).status).toBe(403);
    // Cara (made at the welcome) has no password: nobody links her account.
    const asCara = { mode: 'link', email: 'cara@example.com', password: 'anything at all' };
    expect((await page.call(pageTag({ subject: 'hub-cara-2' }), 'POST', WELCOME, asCara)).status).toBe(403);
    // Dana is linked to hub-dana on this link already.
    const asDana = { mode: 'link', email: 'dana@example.com', password: 'dana password one' };
    const twice = await page.call(pageTag({ subject: 'hub-dana-2' }), 'POST', WELCOME, asDana);
    expect(twice.status, twice.body).toBe(409);
    expect(await findHubPerson(t.handle.db, 'link', 'hub-dana-2')).toBeUndefined();
  });

  it('a malformed choice is refused before anything is checked', async () => {
    const tag = pageTag({ subject: 'hub-bad', email: 'bad@hub.example' });
    for (const body of [{}, { mode: 'merge' }, { mode: 'link', email: 'x' }, { mode: 'create', admin: true }]) {
      expect((await page.call(tag, 'POST', WELCOME, body)).status).toBe(400);
    }
  });
});
