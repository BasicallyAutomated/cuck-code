/**
 * The admin account the LAN page signs in by (./admin-account.ts): none before first-run onboarding, the admin with
 * their argon2id hash right after it; the source keeps an answer for its window and asks again after it, and a
 * failed read is never kept.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../../features/auth/local.ts';
import { adminAccountSource, namesAccount, readAdminAccount } from './admin-account.ts';
import { verifyPassword } from './password.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const servers: TestServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((t) => t.close()));
});

async function fresh(): Promise<TestServer> {
  const t = await testServer({ LOCAL_TOKEN: TOKEN });
  servers.push(t);
  return t;
}

const onboard = (t: TestServer) =>
  t.request('POST', '/v1/auth/onboarding', {
    token: TOKEN,
    body: { displayName: 'Ada', email: 'Owner@Example.com', password: 'a long admin password' },
  });

describe('the admin account', () => {
  it('is none before onboarding, and the admin with an argon2id hash after it', async () => {
    const t = await fresh();
    expect(await readAdminAccount(t.handle.db)).toBeNull();
    expect((await onboard(t)).statusCode).toBe(200);
    const account = await readAdminAccount(t.handle.db);
    expect(account).toMatchObject({ userId: LOCAL_USER_ID, email: 'Owner@Example.com' });
    expect(await verifyPassword('a long admin password', account?.passwordHash ?? '')).toBe(true);
    expect(account !== null && namesAccount(account, '  owner@EXAMPLE.com ')).toBe(true);
    expect(account !== null && namesAccount(account, 'other@example.com')).toBe(false);
  });

  it('keeps an answer for its window, then reads again', async () => {
    const t = await fresh();
    let clock = 1_000;
    const source = adminAccountSource(t.handle.db, { now: () => clock, ttlMs: 2_000 });
    expect(await source()).toBeNull();
    expect((await onboard(t)).statusCode).toBe(200);
    clock += 1_999;
    expect(await source()).toBeNull();
    clock += 1;
    expect((await source())?.userId).toBe(LOCAL_USER_ID);
  });
});
