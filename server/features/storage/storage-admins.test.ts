/**
 * Who sets storage limits once there are people (accounts phase 2b, ./limits.ts › setLimit): any admin of this app
 * (`isServerAdmin`: a `server_admins` row, or the first person), never only the first person; a second person who is
 * not an admin is refused, whatever their role in the organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { limitOf, setLimit } from './limits.ts';

describe('storage limits: set by an admin of this app', () => {
  let t: TestServer;
  let member: string;
  let admin: string;

  beforeAll(async () => {
    t = await testServer();
    // Both in the first person's organisation as its owners: the org role is not what makes an admin.
    member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
    admin = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
  });
  afterAll(async () => t.close());

  it('refuses a second person who is not an admin', async () => {
    const principal = await personPrincipal(t.handle.db, member, t.now(), LOCAL_ORG_ID);
    await expect(setLimit(t.handle.db, principal, { kind: 'person', id: member }, 1000, t.now())).rejects.toMatchObject(
      { code: 'forbidden' },
    );
    expect(await limitOf(t.handle.db, t.config, { kind: 'person', id: member })).toBeNull();
  });

  it('lets a second admin set one, as the first person may', async () => {
    const principal = await personPrincipal(t.handle.db, admin, t.now(), LOCAL_ORG_ID);
    await setLimit(t.handle.db, principal, { kind: 'person', id: member }, 1000, t.now());
    expect(await limitOf(t.handle.db, t.config, { kind: 'person', id: member })).toBe(1000);
    await setLimit(
      t.handle.db,
      await localPrincipal(t.handle.db, t.now()),
      { kind: 'org', id: LOCAL_ORG_ID },
      5000,
      t.now(),
    );
    expect(await limitOf(t.handle.db, t.config, { kind: 'org', id: LOCAL_ORG_ID })).toBe(5000);
  });
});
