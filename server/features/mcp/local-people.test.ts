/**
 * The MCP server's people once there are more than one (accounts phase 2b, ./local.ts): `membershipsFor` answers a
 * person's own organisations from `org_members` (the first person's answer unchanged), and a connection acts as ITS
 * person (`localPrincipalFor`), never as the first person: a second person's connection is theirs, with their rights,
 * and stops working when they are disabled or leave the organisation it names.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isServerAdmin } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import type { LiveConnection } from './connections.ts';
import { launchConnection, localPrincipalFor, membershipsFor } from './local.ts';

describe('MCP in local mode: each connection is its own person', () => {
  let t: TestServer;
  let studio: string;
  let person: string;
  const connectionOf = (userId: string): LiveConnection => ({
    id: randomUUID(),
    userId,
    label: 'Their laptop',
    client: 'other',
    writeScopes: [],
    orgIds: [LOCAL_ORG_ID],
    projectIds: [randomUUID()],
  });

  beforeAll(async () => {
    t = await testServer();
    studio = await addOrg(t.handle.db, 'Studio');
    person = await addPerson(t.handle.db, {
      name: 'Bea',
      orgs: [
        { orgId: LOCAL_ORG_ID, role: 'member' },
        { orgId: studio, role: 'admin' },
      ],
    });
  });
  afterAll(async () => t.close());

  it('answers the first person’s one organisation, as the owner, as before', async () => {
    const memberships = await membershipsFor(t.built.services, LOCAL_USER_ID);
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ orgId: LOCAL_ORG_ID, roleId: 'owner' });
  });

  it('answers a second person’s own organisations with their role in each', async () => {
    const memberships = await membershipsFor(t.built.services, person);
    const byOrg = (a: { orgId: string }, b: { orgId: string }) => a.orgId.localeCompare(b.orgId);
    expect(memberships.map(({ orgId, roleId }) => ({ orgId, roleId })).sort(byOrg)).toEqual(
      [
        { orgId: LOCAL_ORG_ID, roleId: 'member' },
        { orgId: studio, roleId: 'admin' },
      ].sort(byOrg),
    );
    expect(memberships.find((row) => row.orgId === studio)?.name).toBe('Studio');
    expect(await membershipsFor(t.built.services, randomUUID())).toEqual([]);
  });

  it('acts through a second person’s connection as that person, never as the first', async () => {
    const connection = connectionOf(person);
    const principal = await localPrincipalFor(t.built.services, connection);
    expect(principal).toMatchObject({ userId: person, sessionId: connection.id, org: { id: LOCAL_ORG_ID } });
    expect(principal.org?.roleId).toBe('member');
    expect(principal.reauthAt.getTime()).toBe(0);
    expect(isServerAdmin(principal)).toBe(false);
  });

  it('acts through this app’s own connection as the first person, as before', async () => {
    const principal = await localPrincipalFor(t.built.services, launchConnection);
    expect(principal).toMatchObject({
      userId: LOCAL_USER_ID,
      sessionId: launchConnection.id,
      org: { id: LOCAL_ORG_ID },
    });
    expect(principal.reauthAt.getTime()).toBe(0);
  });

  it('refuses a connection whose person left its organisation, or was disabled', async () => {
    const connection = connectionOf(person);
    await sql`delete from org_members where org_id = ${LOCAL_ORG_ID} and user_id = ${person}`.execute(t.handle.db);
    await expect(localPrincipalFor(t.built.services, connection)).rejects.toMatchObject({ code: 'not_found' });
    await sql`insert into org_members (org_id, user_id, role_id) values (${LOCAL_ORG_ID}, ${person}, 'member')`.execute(
      t.handle.db,
    );
    await disablePerson(t.handle.db, person, t.now());
    await expect(localPrincipalFor(t.built.services, connection)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await membershipsFor(t.built.services, person)).toEqual([]);
  });
});
