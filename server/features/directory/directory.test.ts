/**
 * The people of this app (accounts phase 2c; ./service.ts has the rules) on the real engine: who may list and change
 * people, what a new person gets (a personal organisation they own, a principal, a LAN sign-in by email), the owner's
 * and the self's refusals, disabling, password resets and a person's own change, and the LAN page's sign-ins ended
 * through the lan module's seam (its rows in `lan_sessions`).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DirectoryPerson, DirectoryPersonList } from '../../../src/api/contract/index.ts';
import { readAdminAccount } from '../../core/auth/admin-account.ts';
import { verifyPassword } from '../../core/auth/password.ts';
import { principalFor } from '../../core/auth/person.ts';
import { personAccountSource } from '../../core/auth/person-accounts.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedPerson } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';

const OWNER_PASSWORD = 'the owner password';
const GRACE_PASSWORD = 'grace password one';

/** A request as the person `userId`, named as the LAN page's forwarder names them (with `signIn`'s key). */
const as = (userId: string, signIn?: string) => ({
  headers: forwardedPerson(userId, signIn) as Record<string, string>,
});

describe('the people directory (accounts phase 2c)', () => {
  let t: TestServer;
  let grace: DirectoryPerson;

  const hashOf = async (userId: string): Promise<string> => {
    const row = await sql<{ password_hash: string }>`select password_hash from users where id = ${userId}`.execute(
      t.handle.db,
    );
    return row.rows[0]?.password_hash ?? '';
  };
  const lanSignIn = async (userId: string): Promise<string> => {
    const hash = randomBytes(32).toString('hex');
    const now = t.now();
    const ends = new Date(now.getTime() + 86_400_000);
    await sql`insert into lan_sessions (token_hash, created_at, last_used_at, expires_at, user_id)
      values (${hash}, ${now.toISOString()}, ${now.toISOString()}, ${ends.toISOString()}, ${userId})`.execute(
      t.handle.db,
    );
    return hash;
  };
  const lanSignIns = async (userId: string): Promise<string[]> => {
    const rows = await sql<{
      token_hash: string;
    }>`select token_hash from lan_sessions where user_id = ${userId}`.execute(t.handle.db);
    return rows.rows.map((row) => row.token_hash).sort();
  };

  beforeAll(async () => {
    t = await testServer();
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      body: { displayName: 'Owner', email: 'owner@example.com', password: OWNER_PASSWORD },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
  });
  afterAll(async () => t.close());

  it('refuses people who are neither admins nor run a shared organisation; lets an owner or admin of one list', async () => {
    const personal = await addOrg(t.handle.db, 'Plain', true);
    const plain = await addPerson(t.handle.db, { name: 'Plain', orgs: [{ orgId: personal, role: 'owner' }] });
    const member = await addPerson(t.handle.db, {
      orgs: [{ orgId: await addOrg(t.handle.db, 'Team'), role: 'member' }],
    });
    for (const who of [plain, member]) {
      expect((await t.request('GET', '/v1/directory/people', as(who))).statusCode).toBe(403);
      const body = { displayName: 'X', email: `${who}x@example.com`, password: 'a long password' };
      expect((await t.request('POST', '/v1/directory/people', { ...as(who), body })).statusCode).toBe(403);
      expect(
        (await t.request('PATCH', `/v1/directory/people/${who}`, { ...as(who), body: { displayName: 'Y' } }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await t.request('POST', `/v1/directory/people/${who}/password`, {
            ...as(who),
            body: { password: 'another long one' },
          })
        ).statusCode,
      ).toBe(403);
    }
    const runner = await addPerson(t.handle.db, {
      orgs: [{ orgId: await addOrg(t.handle.db, 'Shared'), role: 'admin' }],
    });
    const listed = await t.request('GET', '/v1/directory/people', as(runner));
    expect(listed.statusCode, listed.body).toBe(200);
    const { people } = listed.json<DirectoryPersonList>();
    expect(people[0]).toMatchObject({ id: LOCAL_USER_ID, owner: true, admin: true, email: 'owner@example.com' });
    expect(people.map((person) => person.id)).toEqual(expect.arrayContaining([plain, member, runner]));
  });

  it('an admin adds a person: a personal organisation they own, a principal, a LAN sign-in by email, an audit entry', async () => {
    const made = await t.request('POST', '/v1/directory/people', {
      body: { displayName: ' Grace ', email: 'Grace@Example.com', password: GRACE_PASSWORD },
    });
    expect(made.statusCode, made.body).toBe(200);
    grace = made.json<DirectoryPerson>();
    expect(grace).toMatchObject({ displayName: 'Grace', email: 'Grace@Example.com', admin: false, owner: false });
    expect(grace.disabled).toBe(false);

    const principal = await principalFor(t.handle.db, grace.id, t.now());
    expect(principal?.org?.roleId).toBe('owner');
    expect(principal?.server?.admin).not.toBe(true);
    const org = await sql<{ name: string; personal: unknown; member_count: number }>`
      select name, personal, member_count from orgs where id = ${principal?.org?.id ?? ''}`.execute(t.handle.db);
    expect(org.rows[0]).toMatchObject({ name: 'Grace', member_count: 1 });
    expect(Boolean(org.rows[0]?.personal)).toBe(true);

    const account = await personAccountSource(t.handle.db).byEmail(' grace@example.COM ');
    expect(account?.userId).toBe(grace.id);
    expect(await verifyPassword(GRACE_PASSWORD, account?.passwordHash ?? '')).toBe(true);

    const audit = await t.request('GET', '/v1/admin/audit?limit=50&action=person.created');
    expect(audit.json<{ data: { targetId: string }[] }>().data.map((event) => event.targetId)).toContain(grace.id);

    // Made an admin, they hold the admin's rights.
    const admin = await t.request('POST', '/v1/directory/people', {
      body: {
        displayName: 'Second admin',
        email: 'second@example.com',
        password: 'second admin password',
        admin: true,
      },
    });
    expect(admin.json<DirectoryPerson>().admin).toBe(true);
    expect((await principalFor(t.handle.db, admin.json<DirectoryPerson>().id, t.now()))?.server?.admin).toBe(true);
  });

  it('a taken email is 409, whatever its case', async () => {
    const again = await t.request('POST', '/v1/directory/people', {
      body: { displayName: 'Other Grace', email: 'GRACE@example.com', password: 'yet another password' },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json<{ error: { code: string } }>().error.code).toBe('conflict');
  });

  it('the first person is never disabled or demoted, and nobody disables themselves', async () => {
    const second = await addPerson(t.handle.db, { name: 'Admin two', admin: true });
    for (const body of [{ disabled: true }, { admin: false }]) {
      expect((await t.request('PATCH', `/v1/directory/people/${LOCAL_USER_ID}`, { body })).statusCode).toBe(409);
      expect(
        (await t.request('PATCH', `/v1/directory/people/${LOCAL_USER_ID}`, { ...as(second), body })).statusCode,
      ).toBe(409);
    }
    const self = await t.request('PATCH', `/v1/directory/people/${second}`, {
      ...as(second),
      body: { disabled: true },
    });
    expect(self.statusCode).toBe(409);
    expect((await principalFor(t.handle.db, second, t.now()))?.server?.admin).toBe(true);
    // Control: another admin's change goes through.
    const renamed = await t.request('PATCH', `/v1/directory/people/${second}`, { body: { displayName: 'Admin 2' } });
    expect(renamed.json<DirectoryPerson>().displayName).toBe('Admin 2');
  });

  it('a disabled person has no principal, is refused, and loses their LAN sign-ins; enabled, they are back', async () => {
    const signIn = await lanSignIn(grace.id);
    const owners = await lanSignIns(LOCAL_USER_ID);
    await lanSignIn(LOCAL_USER_ID);
    const disabled = await t.request('PATCH', `/v1/directory/people/${grace.id}`, { body: { disabled: true } });
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect(disabled.json<DirectoryPerson>().disabled).toBe(true);
    expect(await principalFor(t.handle.db, grace.id, t.now())).toBeNull();
    expect((await t.request('GET', '/v1/auth/session', as(grace.id))).statusCode).toBe(401);
    expect(await lanSignIns(grace.id)).not.toContain(signIn);
    expect(await lanSignIns(grace.id)).toEqual([]);
    expect((await lanSignIns(LOCAL_USER_ID)).length).toBe(owners.length + 1);
    expect(await personAccountSource(t.handle.db).enabled(grace.id)).toBe(false);
    expect(await personAccountSource(t.handle.db).byEmail('grace@example.com')).toBeNull();

    const enabled = await t.request('PATCH', `/v1/directory/people/${grace.id}`, { body: { disabled: false } });
    expect(enabled.json<DirectoryPerson>().disabled).toBe(false);
    expect(await principalFor(t.handle.db, grace.id, t.now())).not.toBeNull();
    expect((await t.request('GET', '/v1/auth/session', as(grace.id))).statusCode).toBe(200);
  });

  it("an admin's reset sets the new password and ends the old one and the sign-ins; the owner's is the owner's", async () => {
    await lanSignIn(grace.id);
    const reset = await t.request('POST', `/v1/directory/people/${grace.id}/password`, {
      body: { password: 'grace password two' },
    });
    expect(reset.statusCode, reset.body).toBe(200);
    expect(reset.json()).toEqual({ done: true });
    expect(await verifyPassword('grace password two', await hashOf(grace.id))).toBe(true);
    expect(await verifyPassword(GRACE_PASSWORD, await hashOf(grace.id))).toBe(false);
    expect(await lanSignIns(grace.id)).toEqual([]);

    const second = await addPerson(t.handle.db, { name: 'Admin three', admin: true });
    const taken = await t.request('POST', `/v1/directory/people/${LOCAL_USER_ID}/password`, {
      ...as(second),
      body: { password: 'took the owner account' },
    });
    expect(taken.statusCode).toBe(403);
    // The owner's own reset sets the admin account's password, which the LAN page signs in by.
    const own = await t.request('POST', `/v1/directory/people/${LOCAL_USER_ID}/password`, {
      body: { password: 'the owner password two' },
    });
    expect(own.statusCode, own.body).toBe(200);
    const account = await readAdminAccount(t.handle.db);
    expect(await verifyPassword('the owner password two', account?.passwordHash ?? '')).toBe(true);
    expect(await verifyPassword(OWNER_PASSWORD, account?.passwordHash ?? '')).toBe(false);
  });

  it('a person changes their own password with the current one, keeping the page they did it from', async () => {
    const here = await lanSignIn(grace.id);
    const elsewhere = await lanSignIn(grace.id);
    const wrong = await t.request('POST', '/v1/directory/me/password', {
      ...as(grace.id, here),
      body: { current: 'not my password', password: 'grace password three' },
    });
    expect(wrong.statusCode).toBe(403);
    expect(await lanSignIns(grace.id)).toEqual([here, elsewhere].sort());
    const changed = await t.request('POST', '/v1/directory/me/password', {
      ...as(grace.id, here),
      body: { current: 'grace password two', password: 'grace password three' },
    });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(await verifyPassword('grace password three', await hashOf(grace.id))).toBe(true);
    expect(await lanSignIns(grace.id)).toEqual([here]);
    const audit = await t.request('GET', '/v1/admin/audit?limit=50&action=person.passwordChanged');
    expect(audit.json<{ data: { targetId: string }[] }>().data.map((event) => event.targetId)).toContain(grace.id);
  });

  it("a person's own change is rate-limited per person", async () => {
    const someone = await t.request('POST', '/v1/directory/people', {
      body: { displayName: 'Guesser', email: 'guesser@example.com', password: 'guesser password' },
    });
    const id = someone.json<DirectoryPerson>().id;
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const answer = await t.request('POST', '/v1/directory/me/password', {
        ...as(id),
        body: { current: `guess number ${String(i)}`, password: 'never set at all' },
      });
      statuses.push(answer.statusCode);
    }
    expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 403));
    expect(statuses[10]).toBe(429);
    // Another person's bucket is their own.
    const other = await t.request('POST', '/v1/directory/me/password', {
      ...as(grace.id),
      body: { current: 'not it', password: 'never set at all' },
    });
    expect(other.statusCode).toBe(403);
  });
});
