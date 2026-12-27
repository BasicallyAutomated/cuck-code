/**
 * An organisation's members say which memberships its AutoHUB gave (accounts phase 5; ./service.ts › membersOf reads
 * `hub_memberships`, ../app-link/hub-businesses.ts): `fromHub` true for a membership the hub's directory gave, false for
 * one made here, in the list and in every change's answer. A hub-given membership removed by hand takes its row with it,
 * so the person added again by hand is a manual member.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MyOrganization, OrganizationMemberList } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';

describe('members given by an AutoHUB (accounts phase 5)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  const person = async (name: string) => {
    const personal = await addOrg(t.handle.db, name, true);
    return addPerson(t.handle.db, { name, orgs: [{ orgId: personal, role: 'owner' }] });
  };
  const members = async (orgId: string) =>
    (await t.request('GET', `/v1/organizations/${orgId}/members`)).json<OrganizationMemberList>().members;
  const fromHubOf = (list: OrganizationMemberList['members']) =>
    Object.fromEntries(list.map((member) => [member.userId, member.fromHub]));

  it('marks the memberships the hub gave, and only those, in the list and in every answer', async () => {
    const made = await t.request('POST', '/v1/organizations', { body: { name: 'Home Lab Ops' } });
    const orgId = made.json<MyOrganization>().id;
    const ada = await person('Ada');
    const bea = await person('Bea');
    for (const userId of [ada, bea]) {
      const added = await t.request('POST', `/v1/organizations/${orgId}/members`, {
        body: { userId, roleId: 'member' },
      });
      expect(added.statusCode, added.body).toBe(200);
    }
    // The hub's directory gave Ada's membership (as hub-directory.ts writes it).
    await sql`insert into hub_memberships (link_id, business_id, org_id, user_id)
      values ('link-a', 'biz-ops', ${orgId}, ${ada})`.execute(t.handle.db);

    expect(fromHubOf(await members(orgId))).toEqual({ [LOCAL_USER_ID]: false, [ada]: true, [bea]: false });
    // A change answers the members it leaves, marked the same.
    const changed = await t.request('PATCH', `/v1/organizations/${orgId}/members/${bea}`, {
      body: { roleId: 'admin' },
    });
    expect(fromHubOf(changed.json<OrganizationMemberList>().members)).toEqual({
      [LOCAL_USER_ID]: false,
      [ada]: true,
      [bea]: false,
    });

    // Removed by hand, the hub's row goes with it: added again by hand, Ada is a manual member.
    const removed = await t.request('DELETE', `/v1/organizations/${orgId}/members/${ada}`);
    expect(removed.statusCode, removed.body).toBe(200);
    const left = await sql<{ n: number }>`select count(*) as n from hub_memberships where user_id = ${ada}`.execute(
      t.handle.db,
    );
    expect(left.rows[0]?.n).toBe(0);
    await t.request('POST', `/v1/organizations/${orgId}/members`, { body: { userId: ada, roleId: 'member' } });
    expect(fromHubOf(await members(orgId))[ada]).toBe(false);
  });

  it('another organisation’s hub membership never marks a member here', async () => {
    const one = (await t.request('POST', '/v1/organizations', { body: { name: 'One' } })).json<MyOrganization>().id;
    const two = (await t.request('POST', '/v1/organizations', { body: { name: 'Two' } })).json<MyOrganization>().id;
    const cy = await person('Cy');
    for (const orgId of [one, two]) {
      await t.request('POST', `/v1/organizations/${orgId}/members`, { body: { userId: cy, roleId: 'member' } });
    }
    await sql`insert into hub_memberships (link_id, business_id, org_id, user_id)
      values ('link-a', 'biz-one', ${one}, ${cy})`.execute(t.handle.db);
    expect(fromHubOf(await members(one))[cy]).toBe(true);
    expect(fromHubOf(await members(two))[cy]).toBe(false);
  });
});
