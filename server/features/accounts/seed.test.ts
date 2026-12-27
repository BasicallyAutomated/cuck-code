/**
 * The app default pool seeded from the environment (./seed.ts): a fresh install with a key in the environment pays,
 * a pool the person set is never overwritten (the mutant "seed a pool that is not empty" fails here), a second start
 * writes nothing, and with no key nothing is written and the work still has no account (the negative control). The
 * key never reaches the log or the pool.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AiAccount, AiBilledTo, AiPoolList } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { sealingKey } from './context.ts';
import { ENV_ACCOUNT_IDS } from './env-accounts.ts';
import { accountsDb } from './repo.ts';
import { seedDecision, seedDefaultPool, seedDefaultPoolOnStart } from './seed.ts';

const KEY = 'sk-ant-api03-seed-default-pool-key-xxxxxxxxxxxxxxxxxx';
const FIREWORKS = 'fw-seed-default-pool-key-xxxxxxxxxxxxxxxxxxxxxxxx';
const person = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };

describe('seedDecision', () => {
  it('seeds a missing or empty pool, keeps a set one, and needs something to seed with', () => {
    expect(seedDecision(null, ['a'])).toEqual({ kind: 'seeded', accountIds: ['a'] });
    expect(seedDecision([], ['a', 'b'])).toEqual({ kind: 'seeded', accountIds: ['a', 'b'] });
    expect(seedDecision(['mine'], ['a'])).toEqual({ kind: 'kept', why: 'pool-set' });
    expect(seedDecision(null, [])).toEqual({ kind: 'kept', why: 'no-environment-key' });
    expect(seedDecision([], [])).toEqual({ kind: 'kept', why: 'no-environment-key' });
  });

  it('adds new environment accounts to a pool of only environment accounts, never to one the person set', () => {
    const isEnv = (id: string) => id.startsWith('env-');
    expect(seedDecision(['env-fw'], ['env-ant', 'env-fw'], isEnv)).toEqual({
      kind: 'seeded',
      accountIds: ['env-fw', 'env-ant'],
    });
    expect(seedDecision(['env-fw', 'env-ant'], ['env-ant', 'env-fw'], isEnv)).toEqual({
      kind: 'kept',
      why: 'pool-set',
    });
    expect(seedDecision(['mine', 'env-fw'], ['env-ant', 'env-fw'], isEnv)).toEqual({ kind: 'kept', why: 'pool-set' });
  });
});

describe('the app default pool from the environment (SQLite)', () => {
  let t: TestServer | null = null;
  afterEach(async () => {
    await t?.close();
    t = null;
  });

  const envOf = (server: TestServer) => ({
    db: server.built.services.db,
    key: sealingKey(server.built.services),
    now: () => server.now(),
  });
  const pools = async (server: TestServer) =>
    (await server.request('GET', '/v1/ai-pools')).json<AiPoolList>().pools.filter((pool) => pool.level === 'person');
  const billedTo = async (server: TestServer) => (await server.request('GET', '/v1/ai-billed-to')).json<AiBilledTo>();

  it('a fresh install with a key pays with it; a second start writes nothing', async () => {
    t = await testServer({ ANTHROPIC_API_KEY: KEY, FIREWORKS_API_KEY: FIREWORKS });
    expect((await billedTo(t)).state).toBe('unassigned');
    const first = await seedDefaultPool(envOf(t), person);
    expect(first).toEqual({
      kind: 'seeded',
      accountIds: [ENV_ACCOUNT_IDS.anthropic, ENV_ACCOUNT_IDS.fireworks],
    });
    const [pool] = await pools(t);
    expect(pool?.accountIds).toEqual([ENV_ACCOUNT_IDS.anthropic, ENV_ACCOUNT_IDS.fireworks]);
    expect(pool?.borrowFrom).toBeNull();
    const billed = await billedTo(t);
    expect(billed.state).toBe('billing');
    expect(billed.account?.id).toBe(ENV_ACCOUNT_IDS.anthropic);
    expect(await seedDefaultPool(envOf(t), person)).toEqual({ kind: 'kept', why: 'pool-set' });
    expect((await pools(t))[0]?.accountIds).toEqual([ENV_ACCOUNT_IDS.anthropic, ENV_ACCOUNT_IDS.fireworks]);
  });

  it('never overwrites a pool the person set (the not-empty mutant fails here)', async () => {
    t = await testServer({ ANTHROPIC_API_KEY: KEY });
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: {
        label: 'Mine',
        vendor: 'anthropic',
        scope: 'person',
        secret: 'sk-ant-api03-mine-xxxxxxxxxxxxxxxxxxxxxxxx',
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const mine = created.json<AiAccount>();
    const set = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [mine.id], borrowFrom: null },
    });
    expect(set.statusCode, set.body).toBe(200);
    expect(await seedDefaultPool(envOf(t), person)).toEqual({ kind: 'kept', why: 'pool-set' });
    expect((await pools(t))[0]?.accountIds).toEqual([mine.id]);
    expect((await billedTo(t)).account?.id).toBe(mine.id);
  });

  it('fills a pool the person emptied, keeping its own settings', async () => {
    t = await testServer({ ANTHROPIC_API_KEY: KEY });
    const set = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [], borrowFrom: null },
    });
    expect(set.statusCode, set.body).toBe(200);
    expect(await seedDefaultPool(envOf(t), person)).toEqual({
      kind: 'seeded',
      accountIds: [ENV_ACCOUNT_IDS.anthropic],
    });
    expect((await pools(t))[0]?.accountIds).toEqual([ENV_ACCOUNT_IDS.anthropic]);
  });

  it('a key added to the environment later joins a pool the seed filled with only environment keys', async () => {
    // 2026-11-18 on the build host: a first launch with only FIREWORKS_API_KEY seeded the pool with Fireworks' account; every
    // later launch with ANTHROPIC_API_KEY too kept that pool ("pool-set"), so Anthropic's models had no account.
    t = await testServer({ ANTHROPIC_API_KEY: KEY, FIREWORKS_API_KEY: FIREWORKS });
    const set = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [ENV_ACCOUNT_IDS.fireworks], borrowFrom: null },
    });
    expect(set.statusCode, set.body).toBe(200);
    expect(await seedDefaultPool(envOf(t), person)).toEqual({
      kind: 'seeded',
      accountIds: [ENV_ACCOUNT_IDS.fireworks, ENV_ACCOUNT_IDS.anthropic],
    });
    expect((await pools(t))[0]?.accountIds).toEqual([ENV_ACCOUNT_IDS.fireworks, ENV_ACCOUNT_IDS.anthropic]);
    // Run again with the same environment it writes nothing.
    expect(await seedDefaultPool(envOf(t), person)).toEqual({ kind: 'kept', why: 'pool-set' });
  });

  it('negative control: with no key in the environment nothing is written and nothing pays', async () => {
    t = await testServer();
    expect(await seedDefaultPool(envOf(t), person)).toEqual({ kind: 'kept', why: 'no-environment-key' });
    expect(await pools(t)).toEqual([]);
    expect((await billedTo(t)).state).toBe('unassigned');
  });

  it('the start-up step seeds, and the key never reaches the log or the stored pool', async () => {
    t = await testServer({ ANTHROPIC_API_KEY: KEY });
    const lines: string[] = [];
    const record = (object: unknown, message?: string) => {
      lines.push(JSON.stringify(object) + (message ?? ''));
    };
    const log = { ...t.built.services.log, info: record, error: record, warn: record };
    const services: AppServices = { ...t.built.services, log };
    await seedDefaultPoolOnStart(services);
    await seedDefaultPoolOnStart(services);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('anthropic');
    expect(lines.join('\n')).not.toContain(KEY);
    const stored = await accountsDb(t.built.services.db).selectFrom('ai_pools').selectAll().execute();
    expect(JSON.stringify(stored)).not.toContain(KEY);
    expect((await billedTo(t)).account?.id).toBe(ENV_ACCOUNT_IDS.anthropic);
  });
});
