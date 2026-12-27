/**
 * Organisations (accounts phase 2d; ./service.ts has the rules) on the real engine: who makes one, who sees and
 * manages its members, the owner role and the last-owner rule, personal organisations, `member_count`, the audit
 * entries, and the device's choice (`x-cuck-account`, and `?account=` on the realtime upgrade) honoured only for a
 * member.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MyOrganization, MyOrganizationList, OrganizationMemberList } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedPerson } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';
import { requestPrincipal } from '../auth/local.ts';
import { upgradeHeaders } from '../realtime/hub.ts';

/** A request as the person `userId` (as the LAN page's forwarder names them), in the organisation `account` chose. */
const as = (userId: string | null, account?: string) => ({
  headers: {
    ...(userId === null ? {} : (forwardedPerson(userId) as Record<string, string>)),
    ...(account === undefined ? {} : { 'x-cuck-account': account }),
  },
});

describe('organisations (accounts phase 2d)', () => {
  let t: TestServer;
  /** A person with a personal organisation of their own. */
  const person = async (name: string, admin = false) => {
    const personal = await addOrg(t.handle.db, name, true);
    const id = await addPerson(t.handle.db, { name, admin, orgs: [{ orgId: personal, role: 'owner' }] });
    return { id, personal };
  };
  /** A shared organisation the first person makes (an admin), its id. */
  const makeOrg = async (name: string): Promise<string> => {
    const made = await t.request('POST', '/v1/organizations', { body: { name } });
    expect(made.statusCode, made.body).toBe(200);
    return made.json<MyOrganization>().id;
  };
  const add = (orgId: string, userId: string, roleId: string, by: string | null = null) =>
    t.request('POST', `/v1/organizations/${orgId}/members`, { ...as(by), body: { userId, roleId } });
  const setRole = (orgId: string, userId: string, roleId: string, by: string | null = null) =>
    t.request('PATCH', `/v1/organizations/${orgId}/members/${userId}`, { ...as(by), body: { roleId } });
  const remove = (orgId: string, userId: string, by: string | null = null) =>
    t.request('DELETE', `/v1/organizations/${orgId}/members/${userId}`, as(by));
  const countOf = async (orgId: string) => {
    const rows = await sql<{ member_count: number; rows: number }>`
      select member_count, (select count(*) from org_members where org_id = ${orgId}) as rows
      from orgs where id = ${orgId}`.execute(t.handle.db);
    return rows.rows[0];
  };

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it("only this app's admins make an organisation, and its maker owns it", async () => {
    const plain = await person('Plain');
    expect((await t.request('POST', '/v1/organizations', { ...as(plain.id), body: { name: 'Mine' } })).statusCode).toBe(
      403,
    );
    const made = await t.request('POST', '/v1/organizations', { body: { name: ' Team ' } });
    expect(made.statusCode, made.body).toBe(200);
    const org = made.json<MyOrganization>();
    expect(org).toMatchObject({ name: 'Team', personal: false, roleId: 'owner' });
    const mine = (await t.request('GET', '/v1/organizations/mine')).json<MyOrganizationList>();
    expect(mine.organizations.map((each) => each.id)).toEqual([LOCAL_ORG_ID, org.id]);
    expect(mine.organizations[0]).toMatchObject({ personal: true, roleId: 'owner' });
    expect(await countOf(org.id)).toEqual({ member_count: 1, rows: 1 });
    // A second admin may make one too.
    const admin = await person('Admin two', true);
    const theirs = await t.request('POST', '/v1/organizations', { ...as(admin.id), body: { name: 'Theirs' } });
    expect(theirs.statusCode).toBe(200);
    const listed = await t.request('GET', `/v1/organizations/${theirs.json<MyOrganization>().id}/members`);
    expect(listed.json<OrganizationMemberList>().members.map((each) => [each.userId, each.roleId])).toEqual([
      [admin.id, 'owner'],
    ]);
  });

  it("members see an organisation's members; anyone else is answered as if it were not there", async () => {
    const org = await makeOrg('Seen');
    const alice = await person('Alice');
    const bob = await person('Bob');
    expect((await add(org, alice.id, 'guest')).statusCode).toBe(200);
    const seen = await t.request('GET', `/v1/organizations/${org}/members`, as(alice.id));
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.json<OrganizationMemberList>().members).toEqual([
      expect.objectContaining({ userId: LOCAL_USER_ID, roleId: 'owner', disabled: false }),
      expect.objectContaining({ userId: alice.id, displayName: 'Alice', roleId: 'guest', disabled: false }),
    ]);
    expect((await t.request('GET', `/v1/organizations/${org}/members`, as(bob.id))).statusCode).toBe(404);
    expect((await add(org, bob.id, 'member', bob.id)).statusCode).toBe(404);
    // One of this app's admins sees it without being a member.
    const admin = await person('Admin three', true);
    expect((await t.request('GET', `/v1/organizations/${org}/members`, as(admin.id))).statusCode).toBe(200);
  });

  it('a member manages nothing; an admin manages all but owners; an owner manages owners too', async () => {
    const org = await makeOrg('Roles');
    const orgAdmin = await person('Org admin');
    const member = await person('Member');
    const carol = await person('Carol');
    const dave = await person('Dave');
    expect((await add(org, orgAdmin.id, 'admin')).statusCode).toBe(200);
    expect((await add(org, member.id, 'member')).statusCode).toBe(200);

    expect((await add(org, carol.id, 'member', member.id)).statusCode).toBe(403);
    expect((await setRole(org, member.id, 'admin', member.id)).statusCode).toBe(403);
    expect((await remove(org, orgAdmin.id, member.id)).statusCode).toBe(403);

    expect((await add(org, carol.id, 'member', orgAdmin.id)).statusCode).toBe(200);
    expect((await add(org, dave.id, 'owner', orgAdmin.id)).statusCode).toBe(403);
    expect((await setRole(org, carol.id, 'admin', orgAdmin.id)).statusCode).toBe(200);
    expect((await setRole(org, carol.id, 'owner', orgAdmin.id)).statusCode).toBe(403);
    expect((await setRole(org, LOCAL_USER_ID, 'member', orgAdmin.id)).statusCode).toBe(403);
    expect((await remove(org, LOCAL_USER_ID, orgAdmin.id)).statusCode).toBe(403);
    const removed = await remove(org, carol.id, orgAdmin.id);
    expect(removed.statusCode).toBe(200);
    expect(removed.json<OrganizationMemberList>().members.map((each) => each.userId)).not.toContain(carol.id);

    // The owner may give the owner role (and this app's admins may, without being a member).
    expect((await setRole(org, member.id, 'owner')).statusCode).toBe(200);
    const appAdmin = await person('App admin', true);
    expect((await add(org, dave.id, 'owner', appAdmin.id)).statusCode).toBe(200);
    const members = (await t.request('GET', `/v1/organizations/${org}/members`)).json<OrganizationMemberList>();
    expect(
      members.members
        .filter((each) => each.roleId === 'owner')
        .map((each) => each.userId)
        .sort(),
    ).toEqual([LOCAL_USER_ID, member.id, dave.id].sort());
    expect(await countOf(org)).toEqual({ member_count: 4, rows: 4 });
  });

  it('the last owner is neither demoted nor removed; with a second owner, they may be', async () => {
    const org = await makeOrg('Owners');
    expect((await setRole(org, LOCAL_USER_ID, 'admin')).statusCode).toBe(409);
    expect((await remove(org, LOCAL_USER_ID)).statusCode).toBe(409);
    const second = await person('Second owner');
    expect((await add(org, second.id, 'owner')).statusCode).toBe(200);
    expect((await setRole(org, LOCAL_USER_ID, 'admin')).statusCode).toBe(200);
    // Now the second is the last owner.
    expect((await remove(org, second.id)).statusCode).toBe(409);
    expect((await setRole(org, second.id, 'member', second.id)).statusCode).toBe(409);
  });

  it('a personal organisation takes no other members; fixed roles only; a disabled person is not added', async () => {
    const other = await person('Other');
    expect((await add(LOCAL_ORG_ID, other.id, 'member')).statusCode).toBe(409);
    expect((await add(other.personal, LOCAL_USER_ID, 'member')).statusCode).toBe(409);
    const org = await makeOrg('Fixed');
    expect((await add(org, other.id, 'superuser')).statusCode).toBe(400);
    const gone = await addPerson(t.handle.db, { name: 'Gone', disabledAt: new Date() });
    expect((await add(org, gone, 'member')).statusCode).toBe(409);
    expect((await add(org, other.id, 'member')).statusCode).toBe(200);
    expect((await add(org, other.id, 'member')).statusCode).toBe(409);
    expect(await countOf(org)).toEqual({ member_count: 2, rows: 2 });
  });

  it('audits each change in that organisation', async () => {
    const org = await makeOrg('Audited');
    const eve = await person('Eve');
    await add(org, eve.id, 'member');
    await setRole(org, eve.id, 'admin');
    await remove(org, eve.id);
    const rows = await sql<{ action: string; target_id: string }>`
      select action, target_id from audit_events where org_id = ${org} order by seq`.execute(t.handle.db);
    expect(rows.rows.map((row) => [row.action, row.target_id])).toEqual([
      ['org.updated', org],
      ['member.joined', eve.id],
      ['member.roleChanged', eve.id],
      ['member.removed', eve.id],
    ]);
  });

  it("the device's choice is honoured for a member only, on a request and on the realtime upgrade", async () => {
    const org = await makeOrg('Chosen');
    const alice = await person('Chooser');
    const bob = await person('Outsider');
    await add(org, alice.id, 'member');
    const currentOf = async (userId: string | null, account?: string) =>
      (await t.request('GET', '/v1/organizations/mine', as(userId, account))).json<MyOrganizationList>().currentId;
    expect(await currentOf(alice.id, org)).toBe(org);
    expect(await currentOf(alice.id)).toBe(alice.personal);
    expect(await currentOf(bob.id, org)).toBe(bob.personal);
    expect(await currentOf(null, org)).toBe(org);
    expect(await currentOf(null)).toBe(LOCAL_ORG_ID);

    // The realtime socket names it in its URL (a browser's WebSocket cannot set headers); a header wins.
    const url = `/v1/realtime?v=1&account=${org}`;
    const forAlice = upgradeHeaders(url, { host: 'localhost', ...forwardedPerson(alice.id) });
    expect(forAlice['x-cuck-account']).toBe(org);
    expect((await requestPrincipal(t.handle.db, t.now(), forAlice))?.org?.id).toBe(org);
    const forBob = upgradeHeaders(url, { host: 'localhost', ...forwardedPerson(bob.id) });
    expect((await requestPrincipal(t.handle.db, t.now(), forBob))?.org?.id).toBe(bob.personal);
    expect(upgradeHeaders(url, { 'x-cuck-account': 'from-the-header' })['x-cuck-account']).toBe('from-the-header');
    expect(upgradeHeaders('/v1/realtime', { host: 'localhost' })['x-cuck-account']).toBeUndefined();
  });
});
