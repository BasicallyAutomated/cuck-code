/**
 * Who a memory pass runs as once there are people (accounts phase 2b, ./jobs.ts › personRunPrincipal): the source's
 * own person, built from their row in the job's organisation and never a recent sign-in; a pass whose person is
 * disabled or gone, or not in that organisation, ends with `OwnerGone` (the source is marked `person-gone`).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isKnownPerson } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { OwnerGone } from '../work-queue/principal.ts';
import { personRunPrincipal } from './jobs.ts';

describe('personRunPrincipal: the memory pass’s own person', () => {
  let t: TestServer;
  let studio: string;
  let person: string;

  beforeAll(async () => {
    t = await testServer();
    studio = await addOrg(t.handle.db, 'Studio');
    person = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: studio, role: 'member' }] });
  });
  afterAll(async () => t.close());

  it('builds a second, enabled person’s principal in the job’s organisation', async () => {
    const principal = await personRunPrincipal(t.built.services, person, studio);
    expect(principal).toMatchObject({ userId: person, displayName: 'Bea' });
    expect(principal.org).toMatchObject({ id: studio, roleId: 'member' });
    expect(principal.reauthAt.getTime()).toBe(0);
    expect(isKnownPerson(principal)).toBe(true);
  });

  it('keeps the first person’s pass as it was', async () => {
    const principal = await personRunPrincipal(t.built.services, LOCAL_USER_ID, LOCAL_ORG_ID);
    expect(principal).toMatchObject({ userId: LOCAL_USER_ID, org: { id: LOCAL_ORG_ID } });
    expect(principal.reauthAt.getTime()).toBe(0);
  });

  it('fails with OwnerGone for an unknown person, or one not in the job’s organisation', async () => {
    await expect(personRunPrincipal(t.built.services, randomUUID(), studio)).rejects.toBeInstanceOf(OwnerGone);
    await expect(personRunPrincipal(t.built.services, person, LOCAL_ORG_ID)).rejects.toBeInstanceOf(OwnerGone);
  });

  it('fails with OwnerGone for a disabled person', async () => {
    await disablePerson(t.handle.db, person, t.now());
    await expect(personRunPrincipal(t.built.services, person, studio)).rejects.toBeInstanceOf(OwnerGone);
  });
});
