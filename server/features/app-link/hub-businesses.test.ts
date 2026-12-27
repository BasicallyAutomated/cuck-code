/**
 * Unpairing a hub and its directory (accounts phase 5c, ./repo.ts › wipeLink, ./hub-businesses.ts): the memberships
 * the hub gave end, its businesses' rows go; its organisations, their projects, every account and every membership
 * made here stay, and another hub's rows are untouched. Also the table rules of ./migrations/0012: a `synced` hub
 * person is taken, an organisation a hub names cannot be deleted, and a membership removed by hand takes its hub row.
 */
import { randomUUID } from 'node:crypto';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';
import { refuseHubBusinessChange } from './hub-businesses.ts';
import { wipeLink } from './repo.ts';

describe('unpairing a hub ends only the memberships its directory gave (accounts phase 5c)', () => {
  let t: TestServer;
  const db = () => t.handle.db;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(db())).rows;

  const insertLink = (id: string, name: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${id}`}, ${`https://${id}.example`}, ${name}, 'Owner', ${LOCAL_USER_ID}, '1.0.0',
        '2.12', '["hubDirectory"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(db());
  const business = (linkId: string, businessId: string, orgId: string) =>
    sql`insert into hub_businesses (link_id, business_id, org_id, name)
      values (${linkId}, ${businessId}, ${orgId}, ${businessId})`.execute(db());
  const member = (orgId: string, userId: string, role: string) =>
    sql`insert into org_members (org_id, user_id, role_id) values (${orgId}, ${userId}, ${role})`.execute(db());
  const given = (linkId: string, businessId: string, orgId: string, userId: string) =>
    sql`insert into hub_memberships (link_id, business_id, org_id, user_id)
      values (${linkId}, ${businessId}, ${orgId}, ${userId})`.execute(db());
  const mapped = (linkId: string, subject: string, userId: string, origin: string) =>
    sql`insert into hub_people (link_id, subject, user_id, origin, linked_at)
      values (${linkId}, ${subject}, ${userId}, ${origin}, ${t.now().toISOString()})`.execute(db());
  const membersOf = async (orgId: string) =>
    (
      await rows(
        sql<{ user_id: string; role_id: string }>`select user_id, role_id from org_members where org_id = ${orgId}
          order by user_id`,
      )
    ).map((row) => [row.user_id, row.role_id]);

  let acme: string;
  let globex: string;
  let beta: string;
  let synced: string;
  let linked: string;
  let manual: string;
  let made: string;
  const project = randomUUID();

  beforeAll(async () => {
    t = await testServer();
    await insertLink('link', 'Hub A');
    await insertLink('hub-b', 'Hub B');
    acme = await addOrg(db(), 'Acme');
    globex = await addOrg(db(), 'Globex');
    beta = await addOrg(db(), 'Beta');
    synced = await addPerson(db(), { name: 'Sid Synced' });
    linked = await addPerson(db(), { name: 'Lin Linked' });
    manual = await addPerson(db(), { name: 'Manu Manual' });
    made = await addPerson(db(), { name: 'Owen Owner' });
    await business('link', 'acme', acme);
    await business('link', 'globex', globex);
    await business('hub-b', 'beta', beta);
    await mapped('link', 'p-sid', synced, 'synced');
    await mapped('link', 'p-lin', linked, 'linked');
    await mapped('hub-b', 'q-sid', synced, 'synced');
    // Hub A gave Sid and Lin their memberships; Owen's was given, then made owner here; Manu was added by hand.
    for (const [orgId, userId, role, bizId] of [
      [acme, synced, 'admin', 'acme'],
      [acme, linked, 'member', 'acme'],
      [globex, synced, 'member', 'globex'],
      [globex, made, 'owner', 'globex'],
    ] as const) {
      await member(orgId, userId, role);
      await given('link', bizId, orgId, userId);
    }
    await member(acme, manual, 'member');
    // Hub B gave Sid Beta.
    await member(beta, synced, 'member');
    await given('hub-b', 'beta', beta, synced);
    await sql`insert into code_projects (id, scope, org_id, name) values (${project}, 'org', ${acme}, 'Acme app')`.execute(
      db(),
    );
  });
  afterAll(async () => t.close());

  it('a synced hub person is a row of its own kind; an origin it does not know is refused', async () => {
    const origins = await rows(sql<{ origin: string }>`select origin from hub_people where link_id = 'link'
      order by subject`);
    expect(origins.map((row) => row.origin)).toEqual(['linked', 'synced']);
    const stranger = await addPerson(db(), { name: 'Stranger' });
    await expect(mapped('link', 'p-x', stranger, 'merged')).rejects.toThrow();
  });

  it('an organisation a hub names cannot be renamed or deleted here (403 with the reason); ordinary ones can', async () => {
    await expect(refuseHubBusinessChange(db(), acme, 'rename')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'This organisation is a business of AutoHUB (Hub A): it is renamed there, not here.',
    });
    await expect(refuseHubBusinessChange(db(), beta, 'delete')).rejects.toMatchObject({
      code: 'forbidden',
      message: 'This organisation is a business of AutoHUB (Hub B): it is deleted there, not here.',
    });
    const plain = await addOrg(db(), 'Plain');
    await expect(refuseHubBusinessChange(db(), plain, 'delete')).resolves.toBeUndefined();
    // The database refuses it too while the row is there.
    await expect(sql`delete from orgs where id = ${beta}`.execute(db())).rejects.toThrow(/FOREIGN KEY/i);
  });

  it('unpairing hub A: its memberships end, the rest stays, hub B is untouched', async () => {
    const released = await wipeLink(db(), 'link');
    expect([...released].sort()).toEqual([synced, linked, made].sort());
    // Hub A's memberships ended; Manu's (made here) and Owen's ownership (made here) stay.
    expect(await membersOf(acme)).toEqual([[manual, 'member']]);
    expect(await membersOf(globex)).toEqual([[made, 'owner']]);
    const counts = await rows(sql<{ id: string; member_count: number }>`select id, member_count from orgs
      where id in (${acme}, ${globex}, ${beta})`);
    expect(Object.fromEntries(counts.map((row) => [row.id, row.member_count]))).toEqual({
      [acme]: 1,
      [globex]: 1,
      [beta]: 1,
    });
    // Its businesses' rows and people went; the organisations, the project and the accounts stay.
    expect(await rows(sql`select * from hub_businesses where link_id = 'link'`)).toEqual([]);
    expect(await rows(sql`select * from hub_memberships where link_id = 'link'`)).toEqual([]);
    expect(await rows(sql`select * from hub_people where link_id = 'link'`)).toEqual([]);
    expect(await rows(sql`select id from orgs where id in (${acme}, ${globex})`)).toHaveLength(2);
    expect(await rows(sql`select id from code_projects where id = ${project}`)).toHaveLength(1);
    expect(await rows(sql`select id from users where id in (${synced}, ${linked}, ${made}, ${manual})`)).toHaveLength(
      4,
    );
    // Hub B: its business, its membership and its person are as they were.
    expect(await membersOf(beta)).toEqual([[synced, 'member']]);
    expect(await rows(sql`select business_id from hub_businesses where link_id = 'hub-b'`)).toEqual([
      { business_id: 'beta' },
    ]);
    expect(await rows(sql`select subject from hub_people where link_id = 'hub-b'`)).toEqual([{ subject: 'q-sid' }]);
    // An ordinary organisation now: renamed and deleted here as any other.
    await expect(refuseHubBusinessChange(db(), acme, 'rename')).resolves.toBeUndefined();
  });

  it('a membership removed by hand takes its hub row with it', async () => {
    await sql`delete from org_members where org_id = ${beta} and user_id = ${synced}`.execute(db());
    expect(await rows(sql`select * from hub_memberships where link_id = 'hub-b'`)).toEqual([]);
  });
});
