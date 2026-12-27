/**
 * Who a queued run runs as once there are people (accounts phase 2b, ./principal.ts › principalForRun): the run's own
 * person, built from their row in the run's organisation, as the run's session and never a recent sign-in; a run
 * whose person is disabled or gone, or who left the run's organisation, fails with `OwnerGone` and never runs.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isKnownPerson, isServerAdmin } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, disablePerson } from '../../test/people.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { OwnerGone, principalForRun } from './principal.ts';

describe('principalForRun: the run’s own person', () => {
  let t: TestServer;
  let studio: string;
  let person: string;

  beforeAll(async () => {
    t = await testServer();
    studio = await addOrg(t.handle.db, 'Studio');
    const personal = await addOrg(t.handle.db, 'Bea', true);
    person = await addPerson(t.handle.db, {
      name: 'Bea',
      orgs: [
        { orgId: personal, role: 'owner' },
        { orgId: studio, role: 'member' },
      ],
    });
  });
  afterAll(async () => t.close());

  it('builds a second, enabled person’s principal in the run’s organisation', async () => {
    const runId = randomUUID();
    const principal = await principalForRun(t.built.services, { userId: person, orgId: studio }, runId);
    expect(principal).toMatchObject({ userId: person, displayName: 'Bea', sessionId: `queue:${runId}` });
    expect(principal.org).toMatchObject({ id: studio, roleId: 'member' });
    expect(principal.reauthAt.getTime()).toBe(0);
    expect(isKnownPerson(principal)).toBe(true);
    expect(isServerAdmin(principal)).toBe(false);
  });

  it('keeps the first person’s run as it was', async () => {
    const runId = randomUUID();
    const principal = await principalForRun(t.built.services, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, runId);
    expect(principal).toMatchObject({ userId: LOCAL_USER_ID, sessionId: `queue:${runId}` });
    expect(principal.org?.id).toBe(LOCAL_ORG_ID);
    expect(principal.reauthAt.getTime()).toBe(0);
    expect(isServerAdmin(principal)).toBe(true);
  });

  it('fails with OwnerGone for an unknown person, or one no longer in the run’s organisation', async () => {
    await expect(
      principalForRun(t.built.services, { userId: randomUUID(), orgId: studio }, randomUUID()),
    ).rejects.toBeInstanceOf(OwnerGone);
    await expect(
      principalForRun(t.built.services, { userId: person, orgId: LOCAL_ORG_ID }, randomUUID()),
    ).rejects.toBeInstanceOf(OwnerGone);
    await sql`delete from org_members where org_id = ${studio} and user_id = ${person}`.execute(t.handle.db);
    await expect(
      principalForRun(t.built.services, { userId: person, orgId: studio }, randomUUID()),
    ).rejects.toBeInstanceOf(OwnerGone);
    await sql`insert into org_members (org_id, user_id, role_id) values (${studio}, ${person}, 'member')`.execute(
      t.handle.db,
    );
  });

  it('fails with OwnerGone for a disabled person', async () => {
    await disablePerson(t.handle.db, person, t.now());
    await expect(
      principalForRun(t.built.services, { userId: person, orgId: studio }, randomUUID()),
    ).rejects.toBeInstanceOf(OwnerGone);
    await expect(
      principalForRun(t.built.services, { userId: person, orgId: null }, randomUUID()),
    ).rejects.toBeInstanceOf(OwnerGone);
  });
});
