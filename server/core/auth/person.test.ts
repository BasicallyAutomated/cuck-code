/**
 * Who a request is (./person.ts › principalFor; accounts phase 2): a known, enabled person in the organisation their
 * device chose when they belong to it, else their personal one; their fixed role's permissions there; the admin flag
 * from `server_admins`, and always for the first person (the owner of the install). Unknown and
 * disabled people have no principal, and only principalFor's principals pass core's guard (isKnownPerson).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILT_IN_ROLE_PERMISSIONS } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { principalFor } from './person.ts';
import { isKnownPerson, isServerAdmin, LOCAL_ORG_ID, LOCAL_USER_ID } from './principal.ts';

const PERSON = randomUUID();
const PERSONAL = randomUUID();
const SHARED = randomUUID();
const OTHER = randomUUID();

describe('principalFor', () => {
  let t: TestServer;
  const now = new Date('2026-12-02T12:00:00Z');

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    await sql`insert into users (id, email, email_normalized, display_name)
      values (${PERSON}, 'ada@example.com', 'ada@example.com', 'Ada')`.execute(db);
    await sql`insert into orgs (id, name, personal) values (${PERSONAL}, 'Ada', 1), (${SHARED}, 'Studio', 0),
      (${OTHER}, 'Elsewhere', 0)`.execute(db);
    await sql`insert into org_members (org_id, user_id, role_id) values (${PERSONAL}, ${PERSON}, 'owner'),
      (${SHARED}, ${PERSON}, 'member')`.execute(db);
  });
  afterAll(async () => t.close());

  it('has no principal for an unknown person', async () => {
    expect(await principalFor(t.handle.db, randomUUID(), now)).toBeNull();
  });

  it('builds a known person, in their personal organisation by default, with their role there', async () => {
    const principal = await principalFor(t.handle.db, PERSON, now);
    expect(principal).toMatchObject({ userId: PERSON, email: 'ada@example.com', displayName: 'Ada' });
    expect(principal?.org).toMatchObject({ id: PERSONAL, roleId: 'owner' });
    expect([...(principal?.org?.permissions ?? [])].sort()).toEqual([...BUILT_IN_ROLE_PERMISSIONS.owner].sort());
    expect(principal !== null && isKnownPerson(principal)).toBe(true);
  });

  it('takes the organisation the device chose when the person is a member, with that role', async () => {
    const principal = await principalFor(t.handle.db, PERSON, now, { orgId: SHARED });
    expect(principal?.org).toMatchObject({ id: SHARED, roleId: 'member' });
    expect([...(principal?.org?.permissions ?? [])].sort()).toEqual([...BUILT_IN_ROLE_PERMISSIONS.member].sort());
  });

  it('never takes an organisation the person is not a member of: their personal one instead', async () => {
    const principal = await principalFor(t.handle.db, PERSON, now, { orgId: OTHER });
    expect(principal?.org?.id).toBe(PERSONAL);
    expect((await principalFor(t.handle.db, PERSON, now, { orgId: LOCAL_ORG_ID }))?.org?.id).toBe(PERSONAL);
  });

  it('makes the first person the admin, and nobody else by default', async () => {
    const first = await principalFor(t.handle.db, LOCAL_USER_ID, now);
    expect(first?.org?.id).toBe(LOCAL_ORG_ID);
    expect(first !== null && isServerAdmin(first)).toBe(true);
    expect([...(first?.server?.permissions ?? [])]).toEqual(['code.mode.auto']);
    const person = await principalFor(t.handle.db, PERSON, now);
    expect(person !== null && isServerAdmin(person)).toBe(false);
    expect(person?.server?.permissions.size).toBe(0);
  });

  it('follows server_admins for everyone else; another admin never demotes the first person', async () => {
    await sql`insert into server_admins (user_id) values (${PERSON})`.execute(t.handle.db);
    const person = await principalFor(t.handle.db, PERSON, now);
    expect(person !== null && isServerAdmin(person)).toBe(true);
    const first = await principalFor(t.handle.db, LOCAL_USER_ID, now);
    expect(first !== null && isServerAdmin(first)).toBe(true);
    await sql`delete from server_admins where user_id = ${PERSON}`.execute(t.handle.db);
  });

  it('the first person stays the admin after onboarding, with or without a server_admins row', async () => {
    await sql`update users set onboarding_completed_at = ${now.toISOString()} where id = ${LOCAL_USER_ID}`.execute(
      t.handle.db,
    );
    const without = await principalFor(t.handle.db, LOCAL_USER_ID, now);
    expect(without?.server?.admin).toBe(true);
    await sql`insert into server_admins (user_id) values (${LOCAL_USER_ID})`.execute(t.handle.db);
    expect((await principalFor(t.handle.db, LOCAL_USER_ID, now))?.server?.admin).toBe(true);
  });

  it('isServerAdmin: the admin flag, or the first person built by hand (a job, an import)', async () => {
    const person = await principalFor(t.handle.db, PERSON, now);
    if (person === null) throw new Error('no principal');
    expect(isServerAdmin(person)).toBe(false);
    expect(isServerAdmin({ ...person, server: { permissions: new Set(), admin: true } })).toBe(true);
    expect(isServerAdmin({ ...person, userId: LOCAL_USER_ID, server: { permissions: new Set() } })).toBe(true);
  });

  it('has no principal for a disabled person', async () => {
    await sql`update users set disabled_at = ${now.toISOString()} where id = ${PERSON}`.execute(t.handle.db);
    expect(await principalFor(t.handle.db, PERSON, now)).toBeNull();
    await sql`update users set disabled_at = null where id = ${PERSON}`.execute(t.handle.db);
    expect(await principalFor(t.handle.db, PERSON, now)).not.toBeNull();
  });

  it('a hand-built principal, or a copy without the mark, is not a known person', async () => {
    const built = await principalFor(t.handle.db, PERSON, now);
    if (built === null) throw new Error('no principal');
    expect(isKnownPerson({ ...built })).toBe(true);
    expect(isKnownPerson(JSON.parse(JSON.stringify(built)) as typeof built)).toBe(false);
  });
});
