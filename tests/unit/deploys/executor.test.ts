/**
 * The deploy executor (deploy-runner/src/executor.ts) against a pretend deployment: the happy path to a confirmed
 * deploy, the health gate's automatic rollback, the rollback-tag guard, one lock per target, the reversibility rules,
 * and a restarted runner resuming at the step it was on.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALREADY_BACK,
  DeployExecutor,
  plannedSnapshotName,
  WATCHDOG_DID_IT,
} from '../../../deploy-runner/src/executor.ts';
import type { JobRecord, TargetConfig } from '../../../deploy-runner/src/types.ts';
import { Refusal } from '../../../deploy-runner/src/types.ts';
import { FakeSite, harness, REPO, request, target, type Harness } from './fakes.ts';

const open: Harness[] = [];
function make(...args: Parameters<typeof harness>): Harness {
  const h = harness(...args);
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) {
    h.executor.stop();
    await h.executor.idle();
    h.journal.close();
  }
});

async function live(site: FakeSite, version: string): Promise<void> {
  site.load(version);
  site.images.set(`${REPO}:latest`, site.images.get(`${REPO}:${version}`) ?? '');
  await site.engine().composeUp({ project: 'x', files: [], cwd: '/', services: [] });
}

async function settle(h: Harness, jobId: string): Promise<string> {
  await h.executor.drive(jobId);
  await h.executor.idle();
  return h.journal.job(jobId)?.status ?? 'missing';
}

describe('deploy executor', () => {
  it('deploys through every step, keeps :rollback until confirmed, then releases it', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2'));
    expect(await settle(h, job.id)).toBe('deployed');
    expect(h.site.serving).toBe('v2');
    expect(h.site.images.get(`${REPO}:rollback`)).toBe(h.site.images.get(`${REPO}:v1`));
    const steps = h.journal.steps(job.id).map((s) => `${s.name}:${s.status}`);
    expect(steps).toEqual([
      'pre-gate:version-preflight:done',
      'record-current:done',
      'tag-rollback:done',
      'place-new:done',
      'restart:done',
      'health-gate:done',
    ]);
    expect(h.journal.unconfirmedOf('app')).toBe(job.id);
    expect(h.journal.lockOf('app')).toBeNull();
    const confirmed = await h.executor.confirm(job.id, 'owner', true);
    expect(confirmed.status).toBe('succeeded');
    expect(h.journal.unconfirmedOf('app')).toBeNull();
  });

  it('rolls back by itself when the health gate fails within the set time', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    const started = Date.now();
    const job = h.executor.admit(request('v2'));
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(Date.now() - started).toBeLessThan(5000);
    expect(h.site.serving).toBe('v1');
    expect(h.journal.job(job.id)?.reason).toMatch(/health-gate failed: not healthy within/);
    expect(h.alerts.map((a) => a.title)).toEqual(['Rolling back App v2', 'Rolled back App']);
    expect(h.journal.unconfirmedOf('app')).toBeNull();
  });

  it('refuses a second deploy that would overwrite :rollback before the first is confirmed', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.load('v3');
    const first = h.executor.admit(request('v2'));
    expect(await settle(h, first.id)).toBe('deployed');
    const rollbackBefore = h.site.images.get(`${REPO}:rollback`);
    expect(() => h.executor.admit(request('v3'))).toThrow(Refusal);
    try {
      h.executor.admit(request('v3'));
    } catch (error) {
      expect((error as Refusal).code).toBe('rollback_unconfirmed');
    }
    expect(h.site.images.get(`${REPO}:rollback`)).toBe(rollbackBefore);
    await h.executor.confirm(first.id, 'owner', true);
    const second = h.executor.admit(request('v3'));
    expect(await settle(h, second.id)).toBe('deployed');
  });

  it('holds one lock per target: a deploy in flight refuses another', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    const first = h.executor.admit(request('v2'));
    let code = '';
    try {
      h.executor.admit(request('v2'));
    } catch (error) {
      code = (error as Refusal).code;
    }
    // The guard answers first (the deploy in flight is also the unconfirmed one); both mean "not now".
    expect(['locked', 'rollback_unconfirmed']).toContain(code);
    await settle(h, first.id);
  });

  it('answers the same approval with the job it already made', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    const req = request('v2');
    const a = h.executor.admit(req);
    const b = h.executor.admit(req);
    expect(b.id).toBe(a.id);
    await settle(h, a.id);
  });

  it('snapshots first for a deploy that cannot be undone, and never runs one unattended or in out-of-office mode', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    const plan = { schemaSql: 'ALTER TABLE items DROP COLUMN legacy;' };
    expect(() => h.executor.admit(request('v2', { plan, unattended: true }))).toThrow(/never run unattended/);
    h.executor.setOutOfOffice(true, 'owner');
    expect(() => h.executor.admit(request('v2', { plan }))).toThrow(/Out-of-office/);
    const req = request('v2', { plan });
    const named = plannedSnapshotName('app', req.acceptance.approvalId);
    expect(() =>
      h.executor.admit({ ...req, outOfOfficeOverride: { confirmedBy: 'owner', snapshotName: 'other.snapshot' } }),
    ).toThrow(/Out-of-office/);
    const job = h.executor.admit({ ...req, outOfOfficeOverride: { confirmedBy: 'owner', snapshotName: named } });
    expect(await settle(h, job.id)).toBe('deployed');
    const names = h.journal.steps(job.id).map((s) => s.name);
    expect(names.indexOf('snapshot')).toBeGreaterThan(-1);
    expect(names.indexOf('snapshot')).toBeLessThan(names.indexOf('tag-rollback'));
    expect(h.journal.job(job.id)?.snapshotPath).toMatch(new RegExp(`${named}$`));
  });

  it('refuses a not-reversible deploy on a target with no snapshot command', () => {
    const h = make({ target: target({ snapshot: null }) });
    expect(() => h.executor.admit(request('v2', { plan: { dataMigrations: ['move-roadmap'] } }))).toThrow(
      /no snapshot command/,
    );
  });

  it('a failing pre-gate stops the deploy before anything changes', async () => {
    const h = make({ target: target({ preGates: [{ name: 'key-check', argv: ['fail'], timeoutMs: 1000 }] }) });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2'));
    expect(await settle(h, job.id)).toBe('aborted');
    expect(h.site.serving).toBe('v1');
    expect(h.site.images.get(`${REPO}:latest`)).toBe(h.site.images.get(`${REPO}:v1`));
    expect(h.journal.unconfirmedOf('app')).toBeNull();
    expect(h.journal.lockOf('app')).toBeNull();
  });

  it('a restarted runner resumes the job at the step it was on', async () => {
    const site = new FakeSite();
    const first = make({ site });
    await live(site, 'v1');
    site.load('v2');
    let stopped = false;
    site.onComposeUp = () => {
      if (stopped) return;
      stopped = true;
      first.executor.stop(); // the runner dies right after the restart step's compose up
    };
    const job = first.executor.admit(request('v2'));
    await first.executor.idle();
    expect(first.journal.job(job.id)?.status).toBe('running');
    const restartStep = first.journal.steps(job.id).find((s) => s.name === 'restart');
    expect(restartStep?.status).toBe('running');
    first.journal.close();
    open.splice(open.indexOf(first), 1);
    site.onComposeUp = null;
    const second = make({ site, path: first.path });
    second.executor.resume();
    await second.executor.idle();
    expect(second.journal.job(job.id)?.status).toBe('deployed');
    const steps = second.journal.steps(job.id);
    expect(steps.find((s) => s.name === 'restart')?.attempts).toBe(2);
    expect(steps.find((s) => s.name === 'place-new')?.attempts).toBe(1);
    expect(site.serving).toBe('v2');
  });

  it('does not move a deploy forward while the watchdog is not watching (the fence)', () => {
    const h = make({ fence: { quietMs: 10_000 } });
    expect(() => h.executor.admit(request('v2'))).toThrow(/watchdog has not checked in/);
    h.executor.noteWatched();
    h.site.load('v2');
    expect(h.executor.admit(request('v2')).status).toBe('running');
  });

  it('changes nothing that runs until the watchdog has been handed the job (a quiet runner is then always undoable)', async () => {
    const h = make({ fence: { quietMs: 10_000 } });
    h.executor.noteWatched();
    h.site.load('v2');
    const servingBefore = h.site.serving;
    const job = h.executor.admit(request('v2'));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const before = h.journal.steps(job.id).map((s) => `${s.name}:${s.status}`);
    // Pre-gates and the bookkeeping run; place-new (the first change) waits for a poll that lists the job.
    expect(before).toContain('record-current:done');
    expect(before).toContain('tag-rollback:done');
    expect(before).toContain('place-new:pending');
    expect(h.site.serving).toBe(servingBefore);
    h.executor.noteWatched();
    expect(h.executor.watchView().jobs.map((j) => j.id)).toContain(job.id);
    await h.executor.idle();
    expect(h.journal.job(job.id)?.status).toBe('deployed');
    expect(h.site.serving).toBe('v2');
  });

  /**
   * The watchdog rolls a deploy back by itself while the runner is stopped (SIGSTOP mid-gate on the proof site,
   * 2026-11-24): when the runner comes back it records the watchdog's rollback and only checks the old version's
   * health. Before the fix it ran its own rollback too (a second retag and compose up).
   */
  async function takeover(
    Executor?: typeof DeployExecutor,
    reported = true,
  ): Promise<{ h: Harness; job: JobRecord; ups: number }> {
    const h = make({ fence: { quietMs: 400 }, ...(Executor === undefined ? {} : { Executor }) });
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    h.executor.noteWatched();
    const job = h.executor.admit(request('v2'));
    const polling = setInterval(() => {
      h.executor.noteWatched();
      h.executor.watchView();
    }, 20);
    // The watchdog polls until the new version is up and its gate runs; then this runner "stops" (no more polls).
    for (let i = 0; i < 400; i += 1) {
      if (h.journal.steps(job.id).some((s) => s.name === 'health-gate' && s.status === 'running')) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    clearInterval(polling);
    const before = h.site.composeUps;
    await new Promise((resolve) => setTimeout(resolve, 260));
    // The watchdog's own rollback (bin/watchdog-rollback): :rollback back to :latest, compose up.
    const engine = h.site.engine();
    await engine.tag(`${REPO}:rollback`, `${REPO}:latest`);
    await engine.composeUp({ project: 'x', files: [], cwd: '/', services: [] });
    // The runner answers again: the watchdog's next poll, then its report.
    h.executor.noteWatched();
    if (reported)
      h.executor.watchdogTookOver(job.id, 'rolled back by the watchdog (the runner went quiet during the deploy)');
    await settle(h, job.id);
    // Compose ups since this runner went quiet: the watchdog's one, and the runner's own if it rolled back too.
    return { h, job, ups: h.site.composeUps - before };
  }

  it('a runner back after the watchdog rolled its deploy back records that and does not roll back again', async () => {
    const { h, job, ups } = await takeover();
    expect(h.journal.job(job.id)?.status).toBe('rolled_back');
    expect(h.site.serving).toBe('v1');
    expect(ups).toBe(1);
    const rollback = h.journal.steps(job.id).filter((s) => s.phase === 'rollback');
    expect(rollback.map((s) => `${s.name}:${s.status}`)).toEqual([
      'rollback-retag:done',
      'rollback-restart:done',
      'rollback-health:done',
    ]);
    expect(rollback.slice(0, 2).every((s) => s.detail === WATCHDOG_DID_IT)).toBe(true);
  });

  it('a runner back before the watchdog reported its rollback still sees the target back on :rollback', async () => {
    // A poll the watchdog sent before the runner was stopped is answered when it is let go: the fence looks fresh,
    // but the watchdog's report comes only after it has checked the target's health.
    const { h, job, ups } = await takeover(undefined, false);
    expect(h.journal.job(job.id)?.status).toBe('rolled_back');
    expect(ups).toBe(1);
    const changes = h.journal.steps(job.id).filter((s) => s.name === 'rollback-retag' || s.name === 'rollback-restart');
    expect(changes.every((s) => s.detail === ALREADY_BACK)).toBe(true);
  });

  it('(mutant) a runner that ignores the takeover restarts the target a second time', async () => {
    class IgnoresTakeover extends DeployExecutor {
      protected override watchdogRolledBack(
        _job: JobRecord,
        _target: TargetConfig,
        _step: string,
      ): Promise<string | null> {
        return Promise.resolve(null);
      }
    }
    const { h, job, ups } = await takeover(IgnoresTakeover);
    expect(h.journal.job(job.id)?.status).toBe('rolled_back');
    expect(ups).toBe(2);
  });

  it('rolls back itself when the watchdog did not (no takeover recorded), after waiting for it', async () => {
    const h = make({ fence: { quietMs: 200 } });
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    h.executor.noteWatched();
    const job = h.executor.admit(request('v2'));
    const polling = setInterval(() => {
      h.executor.noteWatched();
      h.executor.watchView();
    }, 20);
    for (let i = 0; i < 400; i += 1) {
      if (h.journal.steps(job.id).some((s) => s.name === 'health-gate' && s.status === 'running')) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    clearInterval(polling);
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(h.site.serving).toBe('v1');
    const detail = h.journal.steps(job.id).find((s) => s.name === 'rollback-restart')?.detail ?? '';
    expect(detail).not.toBe(WATCHDOG_DID_IT);
  });
});
