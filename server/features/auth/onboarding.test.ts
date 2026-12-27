/**
 * First-run onboarding (accounts plan, phase 1; 2026-12-01: any door may onboard, as Open WebUI does). A fresh
 * engine says onboarding is due; the first caller to finish becomes the app's admin with an argon2id password,
 * once; a second attempt, or a racing one, is a conflict. A caller from the network (the LAN page and the AutoHUB
 * hosted page reach the engine through this process's forwarders) may onboard; a caller without the launch token
 * never reaches onboarding at all. Every success leaves one audit entry and never the password.
 */
import type { Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../../core/auth/password.ts';
import { forwardedFor } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { auditDb } from '../audit/repo.ts';
import { LOCAL_USER_ID } from './local.ts';
import type { OnboardingTables } from './onboarding.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const ADMIN = { displayName: 'Ada', email: 'Owner@Example.com', password: 'a long admin password' };

const servers: TestServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((t) => t.close()));
});

async function fresh(): Promise<TestServer> {
  const t = await testServer({ LOCAL_TOKEN: TOKEN });
  servers.push(t);
  return t;
}

const onboard = (t: TestServer, body: unknown, headers: Readonly<Record<string, string>> = {}) =>
  t.request('POST', '/v1/auth/onboarding', { token: TOKEN, body, headers });

const tables = (t: TestServer) => t.handle.db as unknown as Kysely<OnboardingTables>;

describe('first-run onboarding (sqlite, local mode)', () => {
  it('is due on a fresh engine, and done once the admin is made', async () => {
    const t = await fresh();
    const before = await t.request('GET', '/v1/auth/onboarding', { token: TOKEN });
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json()).toEqual({ required: true });

    const done = await onboard(t, ADMIN);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({
      user: { id: LOCAL_USER_ID, displayName: 'Ada', email: 'Owner@Example.com' },
    });
    expect((await t.request('GET', '/v1/auth/onboarding', { token: TOKEN })).json()).toEqual({ required: false });
  });

  it('makes the one person the admin, keeping only an argon2id hash of the password', async () => {
    const t = await fresh();
    expect((await onboard(t, ADMIN)).statusCode).toBe(200);
    const admins = await tables(t).selectFrom('server_admins').select('user_id').execute();
    expect(admins).toEqual([{ user_id: LOCAL_USER_ID }]);
    const user = await tables(t)
      .selectFrom('users')
      .select(['email_normalized', 'password_hash', 'onboarding_completed_at'])
      .where('id', '=', LOCAL_USER_ID)
      .executeTakeFirstOrThrow();
    expect(user.email_normalized).toBe('owner@example.com');
    expect(user.onboarding_completed_at).not.toBeNull();
    expect(user.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(ADMIN.password, user.password_hash ?? '')).toBe(true);
    expect(await verifyPassword('not the password', user.password_hash ?? '')).toBe(false);
  });

  it('runs once: a second attempt is a conflict and changes nothing', async () => {
    const t = await fresh();
    expect((await onboard(t, ADMIN)).statusCode).toBe(200);
    const again = await onboard(t, { ...ADMIN, displayName: 'Someone else', password: 'another password' });
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: 'conflict' } });
    const user = await tables(t)
      .selectFrom('users')
      .select(['display_name', 'password_hash'])
      .where('id', '=', LOCAL_USER_ID)
      .executeTakeFirstOrThrow();
    expect(user.display_name).toBe('Ada');
    expect(await verifyPassword(ADMIN.password, user.password_hash ?? '')).toBe(true);
  });

  it('of two racing attempts, exactly one becomes the admin', async () => {
    const t = await fresh();
    const answers = await Promise.all([
      onboard(t, ADMIN),
      onboard(t, { ...ADMIN, displayName: 'Racer', password: 'the racing password' }),
    ]);
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409]);
    const user = await tables(t)
      .selectFrom('users')
      .select(['display_name', 'password_hash'])
      .where('id', '=', LOCAL_USER_ID)
      .executeTakeFirstOrThrow();
    const winner = answers[0].statusCode === 200 ? ADMIN : { displayName: 'Racer', password: 'the racing password' };
    expect(user.display_name).toBe(winner.displayName);
    expect(await verifyPassword(winner.password, user.password_hash ?? '')).toBe(true);
  });

  it('may be done from the network (the LAN page or the AutoHUB hosted page), and the audit says so', async () => {
    const t = await fresh();
    const done = await onboard(t, ADMIN, forwardedFor('10.20.30.50') as Record<string, string>);
    expect(done.statusCode, done.body).toBe(200);
    const audit = await t.request('GET', '/v1/admin/audit?limit=50&action=account.adminCreated', { token: TOKEN });
    expect(audit.statusCode, audit.body).toBe(200);
    const events = audit.json<{ data: Record<string, unknown>[] }>().data;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'account.adminCreated',
      actorId: LOCAL_USER_ID,
      targetKind: 'member',
      targetId: LOCAL_USER_ID,
      targetLabel: 'Owner@Example.com',
      ipAddress: '10.20.30.50',
    });
    const stored = JSON.stringify(await auditDb(t.handle.db).selectFrom('audit_events').selectAll().execute());
    expect(stored).toContain('"from":"network"');
    expect(stored).not.toContain(ADMIN.password);
  });

  it('records an onboarding at this machine as such', async () => {
    const t = await fresh();
    expect((await onboard(t, ADMIN)).statusCode).toBe(200);
    const stored = JSON.stringify(await auditDb(t.handle.db).selectFrom('audit_events').selectAll().execute());
    expect(stored).toContain('"from":"this-machine"');
  });

  it('never reaches a caller without the launch token (negative control)', async () => {
    const t = await fresh();
    const none = await t.request('POST', '/v1/auth/onboarding', { body: ADMIN });
    expect(none.statusCode).toBe(401);
    const wrong = await t.request('POST', '/v1/auth/onboarding', { token: 'x'.repeat(40), body: ADMIN });
    expect(wrong.statusCode).toBe(401);
    const foreignHost = await onboard(t, ADMIN, { host: 'evil.example' });
    expect(foreignHost.statusCode).toBe(401);
    expect((await t.request('GET', '/v1/auth/onboarding', { token: TOKEN })).json()).toEqual({ required: true });
  });

  it('refuses a short password or a bad email before anything is stored', async () => {
    const t = await fresh();
    expect((await onboard(t, { ...ADMIN, password: 'short' })).statusCode).toBe(400);
    expect((await onboard(t, { ...ADMIN, email: 'not-an-email' })).statusCode).toBe(400);
    expect((await onboard(t, { ...ADMIN, displayName: '   ' })).statusCode).toBe(400);
    expect((await t.request('GET', '/v1/auth/onboarding', { token: TOKEN })).json()).toEqual({ required: true });
    expect(await tables(t).selectFrom('server_admins').select('user_id').execute()).toEqual([]);
  });

  it('limits tries per client address', async () => {
    const t = await fresh();
    const from = forwardedFor('10.20.30.77') as Record<string, string>;
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await onboard(t, { ...ADMIN, password: 'short' }, from)).statusCode);
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
    // Another address still gets through.
    expect((await onboard(t, ADMIN, forwardedFor('10.20.30.78') as Record<string, string>)).statusCode).toBe(200);
  });
});
