/**
 * The watchdog (deploy-runner/watchdog/watchdog.ts) against a scripted runner client and a pretend target: it rolls
 * back itself when the runner goes quiet mid-deploy, asks the runner first when a job overruns while the runner
 * answers, never rolls a job back twice (across its own restart), and reports what it did once the runner is back.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Alert } from '../../../deploy-runner/src/alerts/outbox.ts';
import type { WatchView } from '../../../deploy-runner/src/types.ts';
import type { WatchdogConfig } from '../../../deploy-runner/watchdog/config.ts';
import { ROLLBACK_DECLINED, Watchdog } from '../../../deploy-runner/watchdog/watchdog.ts';

const JOB = '00000000-0000-4000-8000-000000000001';

type Row = Record<string, unknown>;
/** Mutant deadline-from-creation: the deadline counts from when the job was made (a long build runs it out). */
class DeadlineFromCreation extends Watchdog {
  protected override deadlineFrom(row: Row): number | null {
    return Date.parse(String(row['created_at']));
  }
}
/** Mutant rule-ignored: the watchdog rolls back by itself whatever the runner's rule says. */
class RuleIgnored extends Watchdog {
  protected override ruleAllows(): boolean {
    return true;
  }
}

function setup(path = join(mkdtempSync(join(tmpdir(), 'ccwd-')), 'wd.db'), Kind: typeof Watchdog = Watchdog) {
  let now = 1_800_000_000_000;
  let runCode = 0;
  let answering = true;
  let jobs: WatchView['jobs'] = [];
  const calls: string[] = [];
  const runs: string[] = [];
  const alerts: Alert[] = [];
  let healthy = false;
  const config: WatchdogConfig = {
    watchdogId: 'wd-test',
    journalPath: path,
    runner: { url: 'http://runner', clientId: 'watchdog', secretFile: '/dev/null' },
    pollMs: 1000,
    quietMs: 10_000,
    alerts: [],
    targets: new Map([
      [
        'app',
        {
          id: 'app',
          name: 'App',
          deadlineMs: 30_000,
          health: [{ kind: 'page', url: 'http://app/login', contains: 'sign-in' }],
          rollback: { name: 'rollback', argv: ['rollback-app'], timeoutMs: 1000 },
        },
      ],
    ]),
  };
  const watchdog = new Kind({
    config,
    secret: 'x'.repeat(20),
    http: () => Promise.resolve(healthy ? { status: 200, body: 'sign-in' } : { status: 502, body: '' }),
    run: (command, vars) => {
      // The rollback is told which job it rolls back (the far side applies the runner's own restore rule to it).
      runs.push(vars['jobId'] === JOB && vars['targetId'] === 'app' ? command.name : `${command.name} for ?`);
      if (runCode !== 0) return Promise.resolve({ code: runCode, output: 'rule: ask' });
      healthy = true;
      return Promise.resolve({ code: 0, output: 'rolled back' });
    },
    alerts: { raise: (alert) => alerts.push(alert) },
    log: () => undefined,
    now: () => now,
    sleep: () => Promise.resolve(),
    client: {
      call: (method, path, body) => {
        calls.push(`${method} ${path}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`);
        if (!answering) return Promise.reject(new Error('unreachable'));
        if (path === '/v1/watch')
          return Promise.resolve({ runnerId: 'r', now: new Date(now).toISOString(), jobs } satisfies WatchView);
        return Promise.resolve({ ok: true });
      },
    },
  });
  return {
    watchdog,
    calls,
    runs,
    alerts,
    advance: (ms: number) => {
      now += ms;
    },
    setJobs: (next: WatchView['jobs']) => {
      jobs = next;
    },
    setAnswering: (on: boolean) => {
      answering = on;
    },
    setHealthy: (on: boolean) => {
      healthy = on;
    },
    setRunCode: (code: number) => {
      runCode = code;
    },
    createdAt: () => new Date(now).toISOString(),
    path,
  };
}

describe('watchdog', () => {
  it('rolls back itself when the runner goes quiet mid-deploy, once, and reports it when the runner is back', async () => {
    const t = setup();
    t.setJobs([
      {
        id: JOB,
        targetId: 'app',
        status: 'running',
        createdAt: t.createdAt(),
        changedAt: t.createdAt(),
        rule: 'image',
      },
    ]);
    await t.watchdog.tick();
    t.setAnswering(false);
    t.advance(5000);
    await t.watchdog.tick();
    expect(t.runs).toEqual([]); // quiet for less than quietMs: nothing yet
    t.advance(6000);
    await t.watchdog.tick();
    expect(t.runs).toEqual(['rollback']);
    expect(t.alerts.map((a) => a.title)).toEqual([
      'The deploy runner has gone quiet',
      'App rolled back by the watchdog',
    ]);
    t.advance(5000);
    await t.watchdog.tick();
    expect(t.runs).toEqual(['rollback']); // never twice
    // Restarted watchdog: still never twice.
    t.watchdog.close();
    const again = setup(t.path);
    again.setAnswering(false);
    again.advance(60_000);
    await again.watchdog.tick();
    expect(again.runs).toEqual([]);
    again.setAnswering(true);
    again.setJobs([
      {
        id: JOB,
        targetId: 'app',
        status: 'running',
        createdAt: new Date(1_800_000_000_000).toISOString(),
        changedAt: new Date(1_800_000_000_000).toISOString(),
        rule: 'image',
      },
    ]);
    await again.watchdog.tick();
    expect(again.calls.some((c) => c.startsWith('POST /v1/watchdog/took-over') && c.includes(JOB))).toBe(true);
    expect(again.watchdog.record(JOB)?.reported).toBe(true);
    again.watchdog.close();
  });

  it('asks an answering runner to roll back an overrunning job, and acts itself if it still has not', async () => {
    const t = setup();
    t.setJobs([
      {
        id: JOB,
        targetId: 'app',
        status: 'running',
        createdAt: t.createdAt(),
        changedAt: t.createdAt(),
        rule: 'image',
      },
    ]);
    await t.watchdog.tick();
    t.advance(31_000);
    await t.watchdog.tick();
    expect(t.calls.filter((c) => c.startsWith(`POST /v1/jobs/${JOB}/rollback`))).toHaveLength(1);
    expect(t.runs).toEqual([]);
    t.advance(11_000);
    await t.watchdog.tick();
    expect(t.runs).toEqual(['rollback']);
    t.watchdog.close();
  });

  it('when the runner is quiet, rolls back a deployed job only if the target is not healthy', async () => {
    const t = setup();
    t.setJobs([
      {
        id: JOB,
        targetId: 'app',
        status: 'deployed',
        createdAt: t.createdAt(),
        changedAt: t.createdAt(),
        rule: 'image',
      },
    ]);
    t.setHealthy(true);
    await t.watchdog.tick();
    t.setAnswering(false);
    t.advance(20_000);
    await t.watchdog.tick();
    expect(t.runs).toEqual([]);
    t.setHealthy(false);
    t.advance(1000);
    await t.watchdog.tick();
    expect(t.runs).toEqual(['rollback']);
    t.watchdog.close();
  });

  it('refuses a poll interval the runner fence cannot tolerate', () => {
    expect(
      () =>
        new Watchdog({
          config: {
            watchdogId: 'w',
            journalPath: ':memory:',
            runner: { url: 'http://r', clientId: 'watchdog', secretFile: '/x' },
            pollMs: 5000,
            quietMs: 10_000,
            alerts: [],
            targets: new Map(),
          },
          secret: 'x',
          http: () => Promise.reject(new Error('no')),
          run: () => Promise.resolve({ code: 0, output: '' }),
          alerts: { raise: () => undefined },
          log: () => undefined,
        }),
    ).toThrow(/quarter of quietMs/);
  });

  it("counts a job's deadline from its first changing step, never from a long build before it", async () => {
    for (const Kind of [Watchdog, DeadlineFromCreation]) {
      const t = setup(undefined, Kind);
      const created = t.createdAt();
      // A 90-minute build pre-gate: nothing changes, the runner answers throughout.
      t.setJobs([
        { id: JOB, targetId: 'app', status: 'running', createdAt: created, changedAt: null, rule: 'nothing' },
      ]);
      for (let i = 0; i < 9; i += 1) {
        t.advance(10 * 60_000);
        await t.watchdog.tick();
      }
      const asked = t.calls.filter((c) => c.startsWith(`POST /v1/jobs/${JOB}/rollback`)).length;
      if (Kind === Watchdog) {
        expect(asked).toBe(0);
        expect(t.runs).toEqual([]);
        // The build is done and the new version starts: the deadline counts from here.
        const changed = t.createdAt();
        t.setJobs([
          { id: JOB, targetId: 'app', status: 'running', createdAt: created, changedAt: changed, rule: 'image' },
        ]);
        t.advance(20_000);
        await t.watchdog.tick();
        expect(t.calls.filter((c) => c.startsWith(`POST /v1/jobs/${JOB}/rollback`))).toHaveLength(0);
        t.advance(11_000);
        await t.watchdog.tick();
        expect(t.calls.filter((c) => c.startsWith(`POST /v1/jobs/${JOB}/rollback`))).toHaveLength(1);
      } else {
        // The mutant asks the runner to roll back mid-build and then pages a person for a deploy that changed
        // nothing (only the runner's rule, `nothing`, keeps it from retagging :rollback, the version before this one).
        expect(asked).toBe(1);
        expect(t.runs).toEqual([]);
        expect(t.alerts.some((a) => a.title === 'App needs a person')).toBe(true);
      }
      t.watchdog.close();
    }
  });

  it("never rolls back by itself a live deploy that cannot be undone (the runner's rule: ask)", async () => {
    for (const Kind of [Watchdog, RuleIgnored]) {
      const t = setup(undefined, Kind);
      t.setJobs([
        {
          id: JOB,
          targetId: 'app',
          status: 'deployed',
          createdAt: t.createdAt(),
          changedAt: t.createdAt(),
          rule: 'ask',
        },
      ]);
      t.setHealthy(true);
      await t.watchdog.tick();
      t.setAnswering(false);
      t.setHealthy(false);
      t.advance(20_000);
      await t.watchdog.tick();
      t.advance(5000);
      await t.watchdog.tick();
      if (Kind === Watchdog) {
        expect(t.runs).toEqual([]);
        expect(t.alerts.filter((a) => a.title === 'App needs a person')).toHaveLength(1);
        expect(t.watchdog.record(JOB)?.declinedAt).not.toBeNull();
        expect(t.watchdog.record(JOB)?.rolledBackAt).toBeNull();
      } else {
        expect(t.runs).toEqual(['rollback']);
      }
      t.watchdog.close();
    }
  });

  it('a rollback command that answers that the rule says to change nothing is a person, never a rollback', async () => {
    const t = setup();
    t.setJobs([
      {
        id: JOB,
        targetId: 'app',
        status: 'running',
        createdAt: t.createdAt(),
        changedAt: t.createdAt(),
        rule: 'image',
      },
    ]);
    await t.watchdog.tick();
    t.setAnswering(false);
    t.setRunCode(ROLLBACK_DECLINED);
    t.advance(11_000);
    await t.watchdog.tick();
    t.advance(5000);
    await t.watchdog.tick();
    expect(t.runs).toEqual(['rollback']); // asked once; the far side declined
    expect(t.watchdog.record(JOB)?.rolledBackAt).toBeNull();
    expect(t.watchdog.record(JOB)?.declinedAt).not.toBeNull();
    expect(t.alerts.filter((a) => a.title === 'App needs a person')).toHaveLength(1);
    t.setAnswering(true);
    await t.watchdog.tick();
    expect(t.calls.some((c) => c.startsWith('POST /v1/watchdog/took-over'))).toBe(false);
    t.watchdog.close();
  });
});
