/**
 * Who the spend tripwire tells once there are people (accounts phase 2b, ./service.ts › adminsOf): an organisation's
 * enabled members in the owner's or the admin's role, from `org_members`; never its plain members or guests, never a
 * disabled person, and nobody of another organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { adminsOf } from './service.ts';

const sorted = (ids: readonly string[]): string[] => [...ids].sort();

describe('the spend tripwire’s admins of an organisation', () => {
  let t: TestServer;
  let studio: string;

  beforeAll(async () => {
    t = await testServer();
    studio = await addOrg(t.handle.db, 'Studio');
  });
  afterAll(async () => t.close());

  it('is the first person alone in their organisation, as before', async () => {
    expect(await adminsOf(t.built.services, LOCAL_ORG_ID)).toEqual([LOCAL_USER_ID]);
    expect(await adminsOf(t.built.services, studio)).toEqual([]);
  });

  it('is an organisation’s owners and admins, not its members or guests', async () => {
    const owner = await addPerson(t.handle.db, { name: 'Ada', orgs: [{ orgId: studio, role: 'owner' }] });
    const admin = await addPerson(t.handle.db, {
      name: 'Cy',
      orgs: [
        { orgId: studio, role: 'admin' },
        { orgId: LOCAL_ORG_ID, role: 'admin' },
      ],
    });
    await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: studio, role: 'member' }] });
    await addPerson(t.handle.db, { name: 'Gus', orgs: [{ orgId: studio, role: 'guest' }] });
    expect(sorted(await adminsOf(t.built.services, studio))).toEqual(sorted([owner, admin]));
    expect(sorted(await adminsOf(t.built.services, LOCAL_ORG_ID))).toEqual(sorted([LOCAL_USER_ID, admin]));
    // A disabled admin is told nothing (they can no longer act).
    await disablePerson(t.handle.db, admin, t.now());
    expect(await adminsOf(t.built.services, studio)).toEqual([owner]);
    expect(await adminsOf(t.built.services, LOCAL_ORG_ID)).toEqual([LOCAL_USER_ID]);
  });
});
