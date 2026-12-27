/**
 * A business keeps its organisation (accounts phase 5c, ./hub-directory.ts; owner's follow-up 2026-12-06): a business
 * that leaves the hub's directory and comes back, or the same hub (the same address) unpaired and paired again under a
 * new link id, gets its SAME organisation back (its projects live there), renamed to its current name. A different hub
 * address with the same business id is another deployment: a new organisation. Memberships made here are untouched
 * throughout. The real engine; links are rows as pairing writes them (verify-hub-directory-repair.test.ts pairs for real).
 */
import { randomUUID } from 'node:crypto';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DirectoryPerson } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { syncHubDirectory } from './hub-directory.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { unlinkApp } from './service.ts';

const HUB_A = 'https://hub-a.example/api/plugins/cuck';
const HUB_C = 'https://hub-c.example/api/plugins/cuck';

const person = (personId: string, email: string, manage = false) => ({ personId, name: personId, email, manage });

describe('a business keeps its organisation when it comes back (accounts phase 5c)', () => {
  let t: TestServer;
  const db = () => t.handle.db;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(db())).rows;
  const send = (linkId: string, businesses: unknown) =>
    syncHubDirectory(t.built.services, linkId, { type: 'directory', businesses });
  const insertLink = (id: string, url: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${randomUUID()}`}, ${url}, ${`Hub ${id}`}, 'Alex', ${null}, '1.0.0', '2.12',
        '["hubDirectory"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(db());
  const orgOf = async (linkId: string, businessId: string) =>
    (
      await rows(sql<{ org_id: string }>`select org_id from hub_businesses where link_id = ${linkId}
        and business_id = ${businessId}`)
    )[0]?.org_id;
  const nameOf = async (orgId: string) =>
    (await rows(sql<{ name: string }>`select name from orgs where id = ${orgId}`))[0]?.name;
  /** The organisation's members as `email:role` (`+hub` when the hub gave it), by email. */
  const membersOf = async (orgId: string) =>
    (
      await rows(sql<{ email: string; role_id: string; given: number }>`select u.email, m.role_id,
        (select count(*) from hub_memberships h where h.org_id = m.org_id and h.user_id = m.user_id) as given
        from org_members m join users u on u.id = m.user_id where m.org_id = ${orgId} order by u.email`)
    ).map((row) => `${row.email}:${row.role_id}${row.given === 1 ? '+hub' : ''}`);
  const projectsOf = async (orgId: string) =>
    (await rows(sql<{ id: string }>`select id from code_projects where org_id = ${orgId}`)).map((row) => row.id);

  let acme = '';
  let max: DirectoryPerson;
  const project = randomUUID();

  beforeAll(async () => {
    t = await testServer();
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      body: { displayName: 'Owner', email: 'owner@example.com', password: 'the owner password' },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    const made = await t.request('POST', '/v1/directory/people', {
      body: { displayName: 'Max Manual', email: 'max@example.com', password: 'max password one' },
    });
    expect(made.statusCode, made.body).toBe(200);
    max = made.json<DirectoryPerson>();
    await insertLink('link', HUB_A);
    appLinkSeams.fetch = () => Promise.reject(new Error('the hub is away'));
  });
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('a business that leaves the directory and comes back gets its same organisation, renamed', async () => {
    await send('link', [
      { id: 'acme', name: 'Acme', people: [person('p-ada', 'ada@example.com', true), person('p-bob', 'bob@x.org')] },
    ]);
    acme = (await orgOf('link', 'acme')) ?? '';
    expect(acme).not.toBe('');
    await sql`insert into code_projects (id, scope, org_id, name) values (${project}, 'org', ${acme}, 'Acme app')`.execute(
      db(),
    );
    const added = await t.request('POST', `/v1/organizations/${acme}/members`, {
      body: { userId: max.id, roleId: 'guest' },
    });
    expect(added.statusCode, added.body).toBe(200);
    await send('link', []);
    expect(await orgOf('link', 'acme')).toBeUndefined();
    expect(await membersOf(acme)).toEqual(['max@example.com:guest']);
    await send('link', [
      {
        id: 'acme',
        name: 'Acme Again',
        people: [person('p-ada', 'ada@example.com', true), person('p-bob', 'bob@x.org')],
      },
    ]);
    expect(await orgOf('link', 'acme')).toBe(acme);
    expect(await nameOf(acme)).toBe('Acme Again');
    expect(await projectsOf(acme)).toEqual([project]);
    expect(await membersOf(acme)).toEqual([
      'ada@example.com:admin+hub',
      'bob@x.org:member+hub',
      'max@example.com:guest',
    ]);
    expect(await rows(sql`select id from orgs where name like 'Acme%'`)).toHaveLength(1);
  });

  it('a different hub address with the same business id is another deployment: a new organisation', async () => {
    await unlinkApp(t.built.services, 'link');
    expect(await membersOf(acme)).toEqual(['max@example.com:guest']);
    await insertLink('hub-c', HUB_C);
    await send('hub-c', [{ id: 'acme', name: 'Acme of C', people: [person('p-cy', 'cy@c.example')] }]);
    const ofC = (await orgOf('hub-c', 'acme')) ?? '';
    expect(ofC).not.toBe('');
    expect(ofC).not.toBe(acme);
    expect(await membersOf(ofC)).toEqual(['cy@c.example:member+hub']);
    // Hub A's organisation is as unpairing left it: its name, its project, Max's membership made here.
    expect(await nameOf(acme)).toBe('Acme Again');
    expect(await projectsOf(acme)).toEqual([project]);
    expect(await projectsOf(ofC)).toEqual([]);
    expect(await membersOf(acme)).toEqual(['max@example.com:guest']);
  });

  it('the same hub address paired again (a new link id) gets its organisation back', async () => {
    await insertLink('hub-a-again', HUB_A);
    await send('hub-a-again', [
      { id: 'acme', name: 'Acme Returns', people: [person('p-dee', 'dee@a.example', true)] },
      { id: 'globex', name: 'Globex', people: [] },
    ]);
    expect(await orgOf('hub-a-again', 'acme')).toBe(acme);
    expect(await nameOf(acme)).toBe('Acme Returns');
    expect(await projectsOf(acme)).toEqual([project]);
    expect(await membersOf(acme)).toEqual(['dee@a.example:admin+hub', 'max@example.com:guest']);
    // Hub C's Acme stays its own.
    expect(await orgOf('hub-c', 'acme')).not.toBe(acme);
    expect(await orgOf('hub-a-again', 'globex')).not.toBe(acme);
  });
});
