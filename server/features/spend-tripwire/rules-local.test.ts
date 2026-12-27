/**
 * The tripwire's rules (spend tripwire research 2026-12-02 § 4.5, tests 1, 2 and 6): billed spend in a rolling window
 * against a fixed amount, $15 in any 15 minutes or $40 in any 60 by default, and a grace after a resume.
 *
 *  1. The 12-01 replay does not trip: a day of $0.865 billed in small rows, then 8 Chat tab calls of $1.28 in four
 *     minutes. The old rule (4x the normal rate, above $5/h) tripped on it, and still does when an admin turns it on.
 *  2. A billed burst trips: $16 in ten minutes trips the fast rule, $0.75 a minute for an hour the sustained one, and
 *     the same rows on a subscription (`billed` false: an equivalent cost) trip nothing.
 *  6. A resume holds: the next minute's check over the same window does not trip again, nor does the spend the admin
 *     let go on once the grace ends; new spend after it does.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SpendTripwireStatus } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { checkAll } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('the spend tripwire’s rules (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  /** One priced ledger row `minutesAgo` before now. */
  const spend = async (
    usd: number,
    minutesAgo: number,
    row: { billed?: boolean; feature?: string; sessionId?: string | null; account?: string } = {},
  ) => {
    await sql`insert into ai_ledger (id, org_id, user_id, project_id, model_id, outcome, cost_usd, created_at, billed,
        feature, session_id, account_label)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, ${projectId}, ${'anthropic/claude-sonnet-5-5'},
        ${'ok'}, ${usd}, ${new Date(t.now().getTime() - minutesAgo * MINUTE)}, ${row.billed === false ? 0 : 1},
        ${row.feature ?? 'chat'}, ${row.sessionId ?? null}, ${row.account ?? 'Team API key'})`.execute(t.handle.db);
  };
  const tripped = async (): Promise<number> =>
    (await checkAll(t.built.services)).filter((result) => result.tripped).length;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-tripwire-rules-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Rules', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    // Each case starts from an empty ledger, no trip and the default settings, an hour after the last one.
    await sql`delete from ai_ledger`.execute(t.handle.db);
    await sql`delete from spend_tripwire_trips`.execute(t.handle.db);
    await sql`delete from spend_tripwire_settings`.execute(t.handle.db);
    t.advance(60 * MINUTE);
  });

  it('1. the 12-01 replay does not trip under the default rules (the old rule did)', async () => {
    // The day before: $0.865 billed in 48 small rows (nearly all of 1,647 were $0 local models).
    for (let row = 0; row < 48; row += 1) await spend(0.865 / 48, 20 + row * 30);
    // 21:11:54–21:15:09: 8 Chat tab calls on Sonnet 5.5, $1.2833 together.
    for (let call = 0; call < 8; call += 1) await spend(1.2833 / 8, 4 - call * 0.5);
    expect(await tripped()).toBe(0);
    const status = await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire');
    expect(status.state).toBe('armed');
    expect(status.relative).toBe(false);
    expect(status.rules.map((rule) => [rule.id, rule.windowMinutes, rule.maxUsd])).toEqual([
      ['fast', 15, 15],
      ['sustained', 60, 40],
    ]);
    expect(status.rules[0]?.billedUsd).toBeCloseTo(1.28, 2);
    // Control: the old rule, turned on with its old defaults, trips on the same rows ($5.13/h over a $5 floor).
    await call('PUT', '/v1/spend-tripwire', { factor: 4, floorUsdPerHour: 5, windowMinutes: 15, baselineHours: 24 });
    expect(await tripped()).toBe(1);
  });

  it('2. $16 billed in ten minutes trips the fast rule, and names who spent it', async () => {
    const session = (
      await call<{ id: string }>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })
    ).id;
    for (const minutesAgo of [9, 6, 3]) await spend(4, minutesAgo, { sessionId: session });
    await spend(4, 1, { feature: 'knowledge.embed', account: 'Fireworks' });
    expect(await tripped()).toBe(1);
    const trip = (await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire')).trip;
    expect(trip?.rule).toEqual({ windowMinutes: 15, maxUsd: 15 });
    expect(trip?.billedUsd).toBeCloseTo(16, 6);
    expect(trip?.contributors).toEqual([
      { sessionId: session, label: 'New session', accountLabel: 'Team API key', usd: 12 },
      { sessionId: null, label: 'knowledge.embed', accountLabel: 'Fireworks', usd: 4 },
    ]);
  });

  it('2. $0.75 a minute for an hour trips the sustained rule, not the fast one', async () => {
    for (let minute = 0; minute < 60; minute += 1) await spend(0.75, minute + 0.5);
    expect(await tripped()).toBe(1);
    const trip = (await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire')).trip;
    expect(trip?.rule).toEqual({ windowMinutes: 60, maxUsd: 40 });
    expect(trip?.billedUsd).toBeCloseTo(45, 6);
  });

  it('2. control: the same spend on a subscription (an equivalent cost, not billed) trips nothing', async () => {
    for (const minutesAgo of [9, 6, 3, 1]) await spend(4, minutesAgo, { billed: false });
    for (let minute = 0; minute < 60; minute += 1) await spend(0.75, minute + 0.5, { billed: false });
    expect(await tripped()).toBe(0);
    const status = await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire');
    expect(status.rules[0]).toMatchObject({ billedUsd: 0, equivalentUsd: 27.25 });
  });

  it('6. after a resume the same window does not trip again, nor the spend it let go on; new spend does', async () => {
    for (const minutesAgo of [9, 6, 3, 1]) await spend(4, minutesAgo);
    expect(await tripped()).toBe(1);
    const resumed = await call<SpendTripwireStatus>('POST', '/v1/spend-tripwire/resume');
    expect(resumed.state).toBe('armed');
    expect(resumed.graceUntil).not.toBeNull();
    t.advance(MINUTE);
    expect(await tripped(), 'the next minute, over the same window').toBe(0);
    await spend(25, 0.5);
    expect(await tripped(), 'during the grace nothing trips').toBe(0);
    t.advance(31 * MINUTE);
    // The grace is over: only spend after the resume counts, and the $25 made in the grace is in the 60-minute window ($16 + $25 would reach $40).
    expect((await call<SpendTripwireStatus>('GET', '/v1/spend-tripwire')).graceUntil).toBeNull();
    expect(await tripped(), 'the spend before the resume never counts again').toBe(0);
    await spend(16, 1);
    expect(await tripped(), 'new spend after the grace trips').toBe(1);
  });
});
