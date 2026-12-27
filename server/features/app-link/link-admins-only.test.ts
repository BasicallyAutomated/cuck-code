/**
 * Since accounts phase 4a a paired AutoHUB vouches for who opens this app inside it (./page-identity.ts), so WHICH hub
 * is paired is this app's admins' decision: pairing, unpairing and opening the app inside AutoHUB are refused (403) to
 * anyone else, and the link stays as it was. And a hub viewer this process's page door named fails closed: a marked
 * hub-viewer header the engine cannot read is nobody (401), never "no person named", which would be the admin.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forwardedHubViewer } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { insertLink } from './testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { displayName: 'Owner', email: 'owner@example.com', password: 'the owner password' };

describe("the AutoHUB link is this app's admins' (accounts phase 4a)", () => {
  let t: TestServer;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  let member: Record<string, string> = {};
  let admin: Record<string, string> = {};

  const linkRows = async (): Promise<number> =>
    (await sql<{ n: number }>`select count(*) as n from app_links`.execute(t.handle.db)).rows[0]?.n ?? 0;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', { headers: bearer, body: OWNER });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    const mine = await addOrg(t.handle.db, 'Mia', true);
    member = {
      ...bearer,
      ...personHeaders(await addPerson(t.handle.db, { name: 'Mia', orgs: [{ orgId: mine, role: 'owner' }] })),
    };
    const theirs = await addOrg(t.handle.db, 'Ada', true);
    admin = {
      ...bearer,
      ...personHeaders(
        await addPerson(t.handle.db, { name: 'Ada', admin: true, orgs: [{ orgId: theirs, role: 'owner' }] }),
      ),
    };
    await insertLink(t);
  });

  afterAll(async () => {
    await t.close();
  });

  it('refuses a person who is not an admin pairing, opening inside AutoHUB, or unpairing', async () => {
    const pair = await t.request('POST', '/v1/app-link/pair', {
      headers: member,
      body: { hubUrl: 'https://other-hub.example', code: 'ABCD-EFGH' },
    });
    expect(pair.statusCode, pair.body).toBe(403);
    const hosted = await t.request('PUT', '/v1/app-link/hosted-ui', { headers: member, body: { enabled: false } });
    expect(hosted.statusCode, hosted.body).toBe(403);
    const unlink = await t.request('DELETE', '/v1/app-link', { headers: member });
    expect(unlink.statusCode, unlink.body).toBe(403);
    expect(await linkRows()).toBe(1);
  });

  it('lets an admin unpair (the negative control)', async () => {
    const unlink = await t.request('DELETE', '/v1/app-link', { headers: admin });
    expect(unlink.statusCode, unlink.body).toBe(200);
    expect(await linkRows()).toBe(0);
  });

  it('answers a marked hub-viewer header it cannot read as nobody, never the admin', async () => {
    const marked = forwardedHubViewer({ linkId: 'link', subject: 'hub-nina', name: 'Nina', email: null });
    const headers: Record<string, string> = { ...bearer };
    for (const [name, value] of Object.entries(marked)) if (typeof value === 'string') headers[name] = value;
    headers['x-cuck-hub-viewer'] = 'not json at all';
    const session = await t.request('GET', '/v1/auth/session', { headers });
    expect(session.statusCode, session.body).toBe(401);
  });
});
