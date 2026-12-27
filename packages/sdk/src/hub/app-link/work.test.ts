/** The work-done report's wire rules alone (./work.ts); the live proof is verify-app-link-remote-work. */
import { describe, expect, it } from 'vitest';
import { HUB_SPEND_SCHEMA } from '../spend.ts';
import {
  APP_LINK_PATHS,
  APP_LINK_WORK_DONE_SCHEMA,
  APP_LINK_WORK_DONE_VERSION,
  APP_LINK_WORK_SUMMARY_MAX,
  AppLinkWorkDoneError,
  AppLinkWorkDoneLedger,
  appLinkWorkDone,
  attemptsOfHandoff,
  parseAppLinkWorkDone,
  parseAppLinkWorkDoneAnswer,
  workIdOfHandoff,
  type AppLinkWorkDone,
} from './index.ts';

const report = (over: Partial<Record<keyof AppLinkWorkDone, unknown>> = {}): Record<string, unknown> => ({
  schema: APP_LINK_WORK_DONE_SCHEMA,
  version: APP_LINK_WORK_DONE_VERSION,
  workId: 'cuid-work-1',
  hubTaskId: 'ah-task-t1',
  outcome: 'done',
  attempts: 1,
  summary: 'Added the endpoint. VERDICT: PASS',
  sessionId: '9b2f0c4e-0000-4000-8000-000000000001',
  seq: 1,
  decidedAt: '2026-11-18T10:00:00.000Z',
  ...over,
});

describe('work-done report (P.6, P.7)', () => {
  it('posts to /app/work/done', () => {
    expect(APP_LINK_PATHS.workDone).toBe('/app/work/done');
  });

  it('reads a valid report back exactly', () => {
    expect(parseAppLinkWorkDone(report())).toEqual(report());
    expect(parseAppLinkWorkDone(report({ outcome: 'failed', attempts: 3 })).outcome).toBe('failed');
  });

  it('refuses a version it does not know, a wrong schema and a bad outcome', () => {
    expect(() => parseAppLinkWorkDone(report({ version: 2 }))).toThrow(/version 2/);
    expect(() => parseAppLinkWorkDone(report({ schema: HUB_SPEND_SCHEMA }))).toThrow(AppLinkWorkDoneError);
    expect(() => parseAppLinkWorkDone(report({ outcome: 'handed-off' }))).toThrow(/outcome/);
  });

  it('refuses malformed fields', () => {
    expect(() => parseAppLinkWorkDone(null)).toThrow(/object/);
    expect(() => parseAppLinkWorkDone([])).toThrow(/object/);
    expect(() => parseAppLinkWorkDone(report({ workId: '' }))).toThrow(/workId/);
    expect(() => parseAppLinkWorkDone(report({ workId: 'a b' }))).toThrow(/workId/);
    expect(() => parseAppLinkWorkDone(report({ attempts: 0 }))).toThrow(/attempts/);
    expect(() => parseAppLinkWorkDone(report({ attempts: 11 }))).toThrow(/attempts/);
    expect(() => parseAppLinkWorkDone(report({ attempts: 1.5 }))).toThrow(/attempts/);
    expect(() => parseAppLinkWorkDone(report({ seq: 0 }))).toThrow(/seq/);
    expect(() => parseAppLinkWorkDone(report({ summary: 'x'.repeat(APP_LINK_WORK_SUMMARY_MAX + 1) }))).toThrow(
      /summary/,
    );
    expect(() => parseAppLinkWorkDone(report({ decidedAt: 'yesterday' }))).toThrow(/decidedAt/);
    expect(() => parseAppLinkWorkDone(report({ sessionId: 7 }))).toThrow(/sessionId/);
  });

  it('builds a report that its own parser reads, with a long summary cut to the limit', () => {
    const built = appLinkWorkDone({
      workId: 'w',
      hubTaskId: 'ah-task-t',
      outcome: 'failed',
      attempts: 2,
      summary: `  ${'y'.repeat(APP_LINK_WORK_SUMMARY_MAX + 50)}  `,
      sessionId: 's',
      seq: 4,
      decidedAt: '2026-11-18T10:00:00.000Z',
    });
    expect(built.summary).toHaveLength(APP_LINK_WORK_SUMMARY_MAX);
    expect(built.summary.endsWith('…')).toBe(true);
    expect(parseAppLinkWorkDone(built)).toEqual(built);
  });

  it('names the work by the hand-off', () => {
    expect(workIdOfHandoff({ hubTaskId: 'ah-task-1', workId: 'w-1' })).toBe('w-1');
    expect(workIdOfHandoff({ hubTaskId: 'ah-task-1' })).toBe('ah-task-1');
    expect(attemptsOfHandoff({})).toBe(3);
    expect(attemptsOfHandoff({ maxAttempts: 0 })).toBe(1);
    expect(attemptsOfHandoff({ maxAttempts: 99 })).toBe(10);
    expect(attemptsOfHandoff({ maxAttempts: 2 })).toBe(2);
  });

  it('reads the answer only for the work it was asked about', () => {
    expect(parseAppLinkWorkDoneAnswer({ workId: 'w', moved: true }, 'w')).toEqual({ workId: 'w', moved: true });
    expect(parseAppLinkWorkDoneAnswer({ workId: 'w', moved: false, reason: 'task-finished' }, 'w')).toEqual({
      workId: 'w',
      moved: false,
      reason: 'task-finished',
    });
    expect(parseAppLinkWorkDoneAnswer({ workId: 'other', moved: true }, 'w')).toBeNull();
    expect(parseAppLinkWorkDoneAnswer({ workId: 'w', moved: 'yes' }, 'w')).toBeNull();
    expect(parseAppLinkWorkDoneAnswer(null, 'w')).toBeNull();
  });

  it('the ledger acts once per work and install, a resend and a concurrent one answered the same', async () => {
    const ledger = new AppLinkWorkDoneLedger();
    let acted = 0;
    const act = async () => {
      acted += 1;
      await new Promise((done) => setTimeout(done, 5));
      return { workId: 'cuid-work-1', moved: true };
    };
    const parsed = parseAppLinkWorkDone(report());
    const [first, concurrent] = await Promise.all([
      ledger.receive('i-1', parsed, act),
      ledger.receive('i-1', parsed, act),
    ]);
    expect(first).toEqual({ answer: { workId: 'cuid-work-1', moved: true }, duplicate: false });
    expect(concurrent.duplicate).toBe(true);
    const resent = await ledger.receive('i-1', parseAppLinkWorkDone(report({ seq: 9, outcome: 'failed' })), act);
    expect(resent).toEqual({ answer: { workId: 'cuid-work-1', moved: true }, duplicate: true });
    expect(acted).toBe(1);
    expect(ledger.acted('i-1', 'cuid-work-1')).toBe(1);
    // Another install's work of the same id is its own.
    await ledger.receive('i-2', parsed, act);
    expect(acted).toBe(2);
  });

  it('a failed act is not remembered: the resend acts again', async () => {
    const ledger = new AppLinkWorkDoneLedger();
    let calls = 0;
    const parsed = parseAppLinkWorkDone(report());
    await expect(
      ledger.receive('i-1', parsed, () => {
        calls += 1;
        return Promise.reject(new Error('db down'));
      }),
    ).rejects.toThrow('db down');
    const again = await ledger.receive('i-1', parsed, () => {
      calls += 1;
      return Promise.resolve({ workId: 'cuid-work-1', moved: true });
    });
    expect(again.duplicate).toBe(false);
    expect(calls).toBe(2);
  });
});
