/**
 * Remote feature flags: the catalog's defaults, and FLAG_RULES (on, off, per user, per organisation, rollouts). The
 * endpoint on both dialects (L.7): the old hosted build for a signed-in person, local mode for the app's one person (and, there,
 * the service status the lifecycle module answers: both are database-free).
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FLAGS } from '../../../config/flags.ts';
import type { ServiceStatus } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { evaluate, rolloutBucket } from './module.ts';

const TOKEN = randomBytes(24).toString('hex');

describe(`flags over HTTP`, () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({
      FLAG_RULES: JSON.stringify({
        'tours.chat': false,
        'server.only': true,
        'local.person': { users: [LOCAL_USER_ID] },
        'local.org': { orgs: [LOCAL_ORG_ID] },
      }),
      LOCAL_TOKEN: TOKEN,
    });
  });
  afterAll(async () => t.close());

  it('answers every catalog flag (defaults unless a rule says otherwise) and the subject', async () => {
    const token = TOKEN;
    const answer = (await t.request('GET', '/v1/flags', { token })).json<{
      flags: Record<string, boolean>;
      subject: { userId: string; workspaceId: string | null };
    }>();
    for (const [name, definition] of Object.entries(FLAGS)) {
      expect(answer.flags[name]).toBe(name === 'tours.chat' ? false : definition.default);
    }
    expect(answer.flags['server.only']).toBe(true);
    expect(answer.subject.userId).toBe(LOCAL_USER_ID);
    expect(answer.subject.workspaceId).not.toBeNull();
    // Rules targeting the local person and organisation hold only for them.
    expect(answer.flags['local.person']).toBe(true);
    expect(answer.flags['local.org']).toBe(true);
    // No sign-in (server) or no launch token (local): refused.
    expect((await t.request('GET', '/v1/flags')).statusCode).toBe(401);
  });

  it('answers the service status without a person', async () => {
    const status = await t.request('GET', '/v1/status?platform=web&version=1.0.0');
    expect(status.statusCode).toBe(200);
    expect(status.json<ServiceStatus>()).toMatchObject({ state: 'ok', minClientVersion: null });
  });
});

describe('flags', () => {
  it('evaluates targeted rules and stable rollouts', () => {
    const subject = { userId: 'u-1', orgId: 'o-1' };
    expect(evaluate('x', undefined, true, subject)).toBe(true);
    expect(evaluate('x', { users: ['u-1'] }, false, subject)).toBe(true);
    expect(evaluate('x', { orgs: ['o-1'] }, false, subject)).toBe(true);
    // Targeted elsewhere: off for this user unless the rule's default says on.
    expect(evaluate('x', { users: ['u-2'] }, true, subject)).toBe(false);
    expect(evaluate('x', { users: ['u-2'], default: true }, false, subject)).toBe(true);
    expect(evaluate('x', {}, true, subject)).toBe(true);
    expect(evaluate('x', { rollout: 100 }, false, subject)).toBe(true);
    expect(evaluate('x', { rollout: 0 }, true, subject)).toBe(false);

    const users = Array.from({ length: 1000 }, (_, i) => `user-${String(i)}`);
    const on = users.filter((userId) => evaluate('y', { rollout: 25 }, false, { userId, orgId: null })).length;
    expect(on).toBeGreaterThan(180);
    expect(on).toBeLessThan(320);
    expect(rolloutBucket('y', 'user-7')).toBe(rolloutBucket('y', 'user-7'));
  });

  it('refuses malformed rules at start', () => {
    const env = { NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:' };
    expect(() => loadConfig({ ...env, FLAG_RULES: '{"x": "yes"}' })).toThrow(/FLAG_RULES/);
    expect(() => loadConfig({ ...env, FLAG_RULES: 'not json' })).toThrow(/FLAG_RULES/);
    expect(() => loadConfig({ ...env, FLAG_RULES: '{"x": {"rollout": 101}}' })).toThrow(/FLAG_RULES/);
  });
});
