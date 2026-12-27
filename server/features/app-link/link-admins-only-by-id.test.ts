/**
 * Accounts phase 4b: the routes by link id stay this app's admins' (./module.ts › linkAdmin), as the single-link
 * routes are (./link-admins-only.test.ts): a person who is not an admin may list the links, never unpair one or switch
 * its "Open this app inside AutoHUB"; the links stay as they were. An admin may (the negative control).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinks } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { displayName: 'Owner', email: 'owner@example.com', password: 'the owner password' };

describe("the AutoHUB links by id are this app's admins' (accounts phase 4b)", () => {
  let t: TestServer;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  let member: Record<string, string> = {};
  let admin: Record<string, string> = {};

  const linkRows = async (): Promise<string[]> =>
    (await sql<{ id: string }>`select id from app_links order by id`.execute(t.handle.db)).rows.map((row) => row.id);
  const insertLink = (id: string, url: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${id}`}, ${url}, ${`Hub ${id}`}, 'Owner', null, '1.0.0', '2.11', '[]', 1000, 'pk',
        'sealed', ${new Date().toISOString()})`.execute(t.handle.db);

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
    await insertLink('link', 'https://hub-a.example');
    await insertLink('hub-b', 'https://hub-b.example');
  });

  afterAll(async () => {
    await t.close();
  });

  it('lets anyone signed in list the links, and refuses a person who is not an admin a change by id', async () => {
    const listed = await t.request('GET', '/v1/app-links', { headers: member });
    expect(listed.statusCode, listed.body).toBe(200);
    expect((JSON.parse(listed.body) as AppLinks).links.map((link) => link.linkId)).toEqual(['link', 'hub-b']);
    const hosted = await t.request('PUT', '/v1/app-links/hub-b/hosted-ui', {
      headers: member,
      body: { enabled: false },
    });
    expect(hosted.statusCode, hosted.body).toBe(403);
    const unlink = await t.request('DELETE', '/v1/app-links/hub-b', { headers: member });
    expect(unlink.statusCode, unlink.body).toBe(403);
    expect(await linkRows()).toEqual(['hub-b', 'link']);
  });

  it('lets an admin switch and unpair one link by its id, and only it (the negative control)', async () => {
    const hosted = await t.request('PUT', '/v1/app-links/hub-b/hosted-ui', {
      headers: admin,
      body: { enabled: false },
    });
    expect(hosted.statusCode, hosted.body).toBe(200);
    expect(JSON.parse(hosted.body)).toMatchObject({ linkId: 'hub-b', hostedUi: false });
    const unlink = await t.request('DELETE', '/v1/app-links/hub-b', { headers: admin });
    expect(unlink.statusCode, unlink.body).toBe(200);
    expect(await linkRows()).toEqual(['link']);
  });
});
