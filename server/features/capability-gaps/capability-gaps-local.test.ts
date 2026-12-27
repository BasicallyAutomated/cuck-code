/**
 * Missing-tool reports in LOCAL mode (SQLite, the app's one person, L.7): the agent's report path (redacted, one row
 * per gap with a count, the daily cap answered `recorded: false`), the person's own read over HTTP, and the weekly
 * summary delivered once as an in-app notification (local mode has no mail channel and no other admin). The
 * per-person, per-organisation and mutant checks are the old hosted build's (./verify-capability-gaps.test.ts).
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppNotification, CapabilityGapsReport, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { scheduleWeekly } from './module.ts';
import { gapsDb } from './repo.ts';
import { DAILY_GAP_CAP } from './rules.ts';
import { capabilityGapSink, runWeekly } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const DAY_MS = 86_400_000;
const SECRET = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';

describe('capability gaps (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const sink = async () => capabilityGapSink(t.built.services, await localPrincipal(t.handle.db, t.now()));
  const at = (sessionId: string) => ({ sessionId, projectId: 'p1', signal: new AbortController().signal });
  const report = () => t.request('GET', '/v1/capability-gaps', { token: TOKEN });

  it('records a gap once with a count, redacted, and refuses the next distinct one past the cap', async () => {
    const gaps = await sink();
    expect(await gaps.report({ wanted: 'Export to CSV', blockedBy: `no tool; token ${SECRET}` }, at('s1'))).toEqual({
      recorded: true,
      repeat: false,
    });
    expect(await gaps.report({ wanted: 'export   to csv!', blockedBy: 'still none' }, at('s2'))).toMatchObject({
      recorded: true,
      repeat: true,
    });
    const rows = await gapsDb(t.handle.db).selectFrom('capability_gaps').selectAll().execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ report_count: 2, org_id: LOCAL_ORG_ID, last_session_id: 's2' });
    expect(JSON.stringify(rows)).not.toContain(SECRET);
    for (let i = 1; i < DAILY_GAP_CAP; i += 1) {
      expect((await gaps.report({ wanted: `tool number ${String(i)}`, blockedBy: 'none' }, at('s'))).recorded).toBe(
        true,
      );
    }
    expect((await gaps.report({ wanted: 'one too many', blockedBy: 'none' }, at('s'))).recorded).toBe(false);
    // A repeat of a known gap still counts past the cap.
    expect((await gaps.report({ wanted: 'Export to CSV', blockedBy: 'none' }, at('s'))).recorded).toBe(true);
  });

  it('lets the person read their reports, most reported first', async () => {
    const answer = await report();
    expect(answer.statusCode, answer.body).toBe(200);
    const body = answer.json<CapabilityGapsReport>();
    expect(body.gaps).toHaveLength(DAILY_GAP_CAP);
    expect(body.gaps[0]).toMatchObject({ reports: 3 });
    expect(body.people).toBe(1);
    expect(body.summary).toBeNull();
    expect((await t.request('GET', '/v1/capability-gaps')).statusCode).toBe(401);
  });

  it('makes the weekly summary once and tells the person in the app', async () => {
    // To the Monday after this week, 09:00 UTC: this week's gaps are last week's then.
    const now = t.now();
    const daysToMonday = (8 - now.getUTCDay()) % 7 || 7;
    const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMonday, 9, 0, 0);
    t.advance(monday - now.getTime());
    const first = await runWeekly(t.built.services);
    expect(first).toMatchObject({ summaries: 1, notified: 1 });
    expect(await runWeekly(t.built.services)).toMatchObject({ summaries: 0, notified: 0 });
    const notes = (await t.request('GET', '/v1/notifications?limit=20', { token: TOKEN })).json<
      CursorPage<AppNotification>
    >().data;
    expect(notes.filter((note) => note.title === 'Missing tools this week')).toHaveLength(1);
    const summary = (await report()).json<CapabilityGapsReport>().summary;
    expect(summary).toMatchObject({ distinctGaps: DAILY_GAP_CAP, people: 1, reports: DAILY_GAP_CAP + 2 });
    // Made already: the tick does not enqueue it again.
    expect(await scheduleWeekly(t.built.services)).toBe(false);
    t.advance(7 * DAY_MS);
    expect(await scheduleWeekly(t.built.services)).toBe(true);
    // A week with no gaps makes no summary row: once its job ran, the tick does not enqueue it again (it ran every
    // 15 minutes all week, overnight 2026-11-19).
    await t.runJobs();
    expect(await scheduleWeekly(t.built.services)).toBe(false);
  });
});
