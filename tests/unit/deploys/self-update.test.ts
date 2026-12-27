/**
 * The runner's rules for a target that updates itself (deploy-runner/src/executor.ts), against a pretend
 * deployment: a rollback of a deploy that cannot be undone restores its snapshot by itself only before `deployed`;
 * after `deployed` a person chooses; the authenticator code (once, with a lockout, never stored); the `{planFile}`
 * handed to a pre-gate; the target lock on everything that changes the target and on nothing that does not; and the
 * journal of an older runner gaining `deployed_at` from its own steps. Each rule's mutant is shown to change the
 * outcome, so the tests are what holds the rule.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { jobFacts } from '../../../deploy-runner/job-facts.ts';
import { parseConfig } from '../../../deploy-runner/src/config.ts';
import { dockerEngine, underLock } from '../../../deploy-runner/src/engine.ts';
import {
  DeployExecutor,
  snapshotSize,
  SNAPSHOT_MANIFEST,
  type CodeVerdict,
  type RestoreRule,
} from '../../../deploy-runner/src/executor.ts';
import { Journal } from '../../../deploy-runner/src/journal.ts';
import { Refusal, type JobRecord, type TargetConfig } from '../../../deploy-runner/src/types.ts';
import { createStatusServer } from '../../../deploy-runner/status/server.ts';
import { base32Decode, totp } from '../../../deploy-runner/status/totp.ts';
import type { AddressInfo } from 'node:net';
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

const DROP = { schemaSql: 'drop table legacy;' };
const restoring = (over: Partial<TargetConfig> = {}): TargetConfig =>
  target({ restore: { name: 'restore', argv: ['put-back', '{snapshotPath}'], timeoutMs: 1000 }, ...over });
const steps = (h: Harness, id: string): string[] => h.journal.steps(id).map((s) => `${s.name}:${s.status}`);

class RestoreSkipped extends DeployExecutor {
  protected override restoreRule(job: JobRecord, t: TargetConfig): RestoreRule {
    const rule = super.restoreRule(job, t);
    return rule === 'restore' ? 'image' : rule;
  }
}
class RestoreAfterDeployed extends DeployExecutor {
  protected override restoreRule(job: JobRecord, t: TargetConfig): RestoreRule {
    const rule = super.restoreRule(job, t);
    return rule === 'ask' ? 'restore' : rule;
  }
}
class RetryWithoutCode extends DeployExecutor {
  protected override retryNeedsCode(): boolean {
    return false;
  }
}
class SnapshotNotAChange extends DeployExecutor {
  protected override changed(jobId: string, t: TargetConfig): boolean {
    return super.changed(jobId, { ...t, restore: null });
  }
}
class CodeIgnored extends DeployExecutor {
  protected override codeVerdict(): CodeVerdict {
    return 'ok';
  }
}

describe('restoring a snapshot on rollback', () => {
  it('before deployed: a failed gate stops the target, restores the snapshot, then moves the images back', async () => {
    const h = make({ target: restoring() });
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(steps(h, job.id).filter((s) => s.startsWith('rollback'))).toEqual([
      'rollback-stop:done',
      'rollback-restore:done',
      'rollback-retag:done',
      'rollback-restart:done',
      'rollback-health:done',
    ]);
    const snapshot = h.journal.job(job.id)?.snapshotPath ?? '';
    expect(h.site.commands).toContain(`restore put-back ${snapshot}`);
    expect(h.site.serving).toBe('v1');
    expect(h.alerts.at(-1)?.body).toMatch(/data snapshot restored/);
  });

  it('mutant restore-skipped: the same failure leaves the data as the new version left it', async () => {
    const h = make({ target: restoring(), Executor: RestoreSkipped });
    await live(h.site, 'v1');
    h.site.load('v2');
    h.site.broken.add('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(h.site.commands.some((c) => c.startsWith('restore '))).toBe(false);
  });

  it('no restore when the new version never started (a pre-gate failed), nor for a reversible deploy', async () => {
    const h = make({ target: restoring({ preGates: [{ name: 'build', argv: ['fail'], timeoutMs: 1000 }] }) });
    await live(h.site, 'v1');
    h.site.load('v2');
    const aborted = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, aborted.id)).toBe('aborted');
    const g = make({ target: restoring() });
    await live(g.site, 'v1');
    g.site.load('v2');
    g.site.broken.add('v2');
    const reversible = g.executor.admit(request('v2'));
    expect(await settle(g, reversible.id)).toBe('rolled_back');
    expect(g.site.commands.some((c) => c.startsWith('restore '))).toBe(false);
  });

  it('after deployed: never by itself; the job waits for a person, who chooses restore or image', async () => {
    const h = make({ target: restoring() });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    expect(h.journal.job(job.id)?.deployedAt).not.toBeNull();
    h.site.broken.add('v2');
    // The confirmation finds it unhealthy: a reversible job would roll back here; this one asks.
    expect((await h.executor.confirm(job.id, 'runner', false)).status).toBe('failed');
    await h.executor.idle();
    expect(steps(h, job.id).some((s) => s.startsWith('rollback'))).toBe(false);
    expect(h.site.serving).toBe('v2');
    expect(h.alerts.at(-1)?.title).toBe('App needs a person');
    expect(h.executor.view(job.id)?.rollbackChoice?.snapshotPath).toBe(h.journal.job(job.id)?.snapshotPath);
    // The hub, the watchdog or Retry cannot pick for the person.
    expect(() => h.executor.rollback(job.id, 'hub:agent', 'please')).toThrow(/choose/);
    expect(() => h.executor.retry(job.id, 'hub:agent')).toThrow(/choose/);
    h.executor.rollback(job.id, 'status:owner', 'chosen', 'restore');
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(h.site.commands.some((c) => c.startsWith('restore '))).toBe(true);
    expect(h.site.serving).toBe('v1');
  });

  it('after deployed, the image-only choice moves the images and leaves the data', async () => {
    const h = make({ target: restoring() });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    h.executor.rollback(job.id, 'watchdog', 'went quiet');
    expect(h.journal.job(job.id)?.status).toBe('failed');
    h.executor.rollback(job.id, 'status:owner', 'chosen', 'image');
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(h.site.commands.some((c) => c.startsWith('restore '))).toBe(false);
    expect(steps(h, job.id).filter((s) => s.startsWith('rollback'))).toEqual([
      'rollback-retag:done',
      'rollback-restart:done',
      'rollback-health:done',
    ]);
  });

  it('mutant restore-after-deployed: the confirmation restores by itself', async () => {
    const h = make({ target: restoring(), Executor: RestoreAfterDeployed });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    h.site.broken.add('v2');
    await h.executor.confirm(job.id, 'runner', false);
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(h.site.commands.some((c) => c.startsWith('restore '))).toBe(true);
  });

  it('a target that cannot restore keeps the old behaviour (images back, automatically)', async () => {
    const h = make();
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    h.site.broken.add('v2');
    await h.executor.confirm(job.id, 'runner', false);
    expect(await settle(h, job.id)).toBe('rolled_back');
    expect(() => h.executor.rollback(job.id, 'status:owner', 'x', 'restore')).toThrow(/no snapshot this target can/);
  });

  it('a folder snapshot counts only once its manifest is written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccsu-snap-'));
    expect(snapshotSize(join(dir, 'missing'))).toBe(0);
    mkdirSync(join(dir, 'copy'));
    writeFileSync(join(dir, 'copy', 'cuck.db'), 'data');
    expect(snapshotSize(join(dir, 'copy'))).toBe(0);
    writeFileSync(join(dir, 'copy', SNAPSHOT_MANIFEST), 'abc  cuck.db\n');
    expect(snapshotSize(join(dir, 'copy'))).toBeGreaterThan(0);
  });
});

describe('the authenticator code', () => {
  const secret = base32Decode('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  const users = [{ name: 'owner', secret }];

  it('is required, checked once, locked after five wrong tries, and never stored', async () => {
    const h = make({ target: target({ requireCode: true }), codeUsers: users });
    await live(h.site, 'v1');
    h.site.load('v2');
    const refusal = (fn: () => unknown): string => {
      try {
        fn();
        return 'admitted';
      } catch (error) {
        return error instanceof Refusal ? error.code : String(error);
      }
    };
    expect(refusal(() => h.executor.admit(request('v2')))).toBe('code_required');
    const now = Date.now();
    const good = totp(secret, now);
    const wrong = good === '000000' ? '111111' : '000000';
    const base = request('v2');
    expect(refusal(() => h.executor.admit({ ...base, acceptance: { ...base.acceptance, code: wrong } }))).toBe(
      'code_wrong',
    );
    const job = h.executor.admit({ ...base, acceptance: { ...base.acceptance, code: good } });
    expect(job.request.acceptance).not.toHaveProperty('code');
    expect(JSON.stringify(h.journal.job(job.id))).not.toContain(good);
    await settle(h, job.id);
    // The same code again, on another card: refused (each code once).
    const again = request('v2');
    expect(refusal(() => h.executor.admit({ ...again, acceptance: { ...again.acceptance, code: good } }))).toBe(
      'code_wrong',
    );
    for (let i = 0; i < 5; i += 1) {
      const r = request('v3');
      refusal(() => h.executor.admit({ ...r, acceptance: { ...r.acceptance, code: wrong } }));
    }
    const last = request('v3');
    expect(
      refusal(() =>
        h.executor.admit({ ...last, acceptance: { ...last.acceptance, code: totp(secret, now + 30_000) } }),
      ),
    ).toBe('code_locked');
    expect(h.journal.recentActions(20).some((a) => a.action === 'deploy.code.wrong')).toBe(true);
  });

  it('mutant code-ignored: a request with no code is admitted (the forged deploy from inside the app)', async () => {
    const h = make({ target: target({ requireCode: true }), codeUsers: users, Executor: CodeIgnored });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2'));
    expect(job.status).toBe('running');
    await settle(h, job.id);
  });

  it('a target that needs a code needs status users to take it from', () => {
    const config = (users: unknown[] | null) => ({
      runnerId: 'r1',
      journalPath: '/var/lib/x/journal.db',
      shipLogDir: '/var/lib/x/ship',
      listen: { host: '127.0.0.1', port: 1 },
      clients: {},
      ...(users === null ? {} : { status: { host: '127.0.0.1', port: 2, users } }),
      targets: [
        {
          id: 'cuckcode',
          name: 'This app',
          images: ['cuckcode-serve'],
          compose: { project: 'p', files: ['/x/c.yml'], cwd: '/x' },
          requireCode: true,
          snapshot: { name: 'snap', argv: ['s', '{snapshotPath}'] },
          restore: { name: 'restore', argv: ['r', '{snapshotPath}'] },
          targetLock: '/var/lib/x/target.lock',
          health: {
            checks: [
              { kind: 'version', url: 'http://x/v', field: 'v' },
              { kind: 'page', url: 'http://x/l', contains: 'x' },
              { kind: 'read', url: 'http://x/r', contains: 'x' },
            ],
          },
        },
      ],
    });
    expect(() => parseConfig(config(null))).toThrow(/requireCode: needs config.status.users/);
    const parsed = parseConfig(config([{ name: 'owner', totpSecretFile: '/etc/x/owner.totp' }]));
    expect(parsed.jobsDir).toBe('/var/lib/x/jobs');
    const t = parsed.targets.get('cuckcode');
    expect(t?.requireCode).toBe(true);
    expect(t?.restore?.name).toBe('restore');
    expect(t?.targetLock).toBe('/var/lib/x/target.lock');
    const noSnapshot = config([{ name: 'owner', totpSecretFile: '/etc/x/owner.totp' }]);
    const raw = noSnapshot.targets[0] as Record<string, unknown>;
    delete raw['snapshot'];
    expect(() => parseConfig(noSnapshot)).toThrow(/restore: needs a snapshot command/);
  });
});

describe('the plan file and the target lock', () => {
  it("hands a pre-gate the request's own plan (0600 in 0700 folders) and the build being served", async () => {
    const h = make({
      target: target({
        preGates: [
          { name: 'plan-check', argv: ['check', '{servedVersion}', '{version}', '{planFile}'], timeoutMs: 1000 },
        ],
      }),
    });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: { schemaSql: 'create table t (id text);' } }));
    expect(await settle(h, job.id)).toBe('deployed');
    const line = h.site.commands.find((c) => c.startsWith('plan-check ')) ?? '';
    const [, , served, version, file] = line.split(' ');
    expect([served, version]).toEqual(['v1', 'v2']);
    const written = JSON.parse(readFileSync(file ?? '', 'utf8')) as Record<string, unknown>;
    expect(written).toEqual({
      targetId: 'app',
      jobId: job.id,
      version: 'v2',
      servedVersion: 'v1',
      self: null,
      plan: { schemaSql: 'create table t (id text);' },
    });
    expect(statSync(file ?? '').mode & 0o777).toBe(0o600);
    expect(statSync(join(file ?? '', '..')).mode & 0o777).toBe(0o700);
  });

  it('runs everything that changes the target under its lock, and the pre-gates outside it', async () => {
    const lock = '/run/test/target.lock';
    const h = make({
      target: restoring({ targetLock: lock, postRestart: [{ name: 'settle', argv: ['true'], timeoutMs: 1000 }] }),
    });
    await live(h.site, 'v1');
    h.site.locked.length = 0;
    h.site.load('v2');
    h.site.broken.add('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('rolled_back');
    const calls = h.site.locked;
    expect(calls.filter((c) => c.startsWith('run version-preflight'))).toEqual(['run version-preflight -']);
    const changing = calls.filter((c) => !c.startsWith('run version-preflight'));
    expect(changing.length).toBeGreaterThanOrEqual(8);
    expect(changing.every((c) => c.endsWith(` ${lock}`))).toBe(true);
    expect(changing).toEqual(
      expect.arrayContaining([
        `run snapshot ${lock}`,
        `tag ${REPO}:rollback ${lock}`,
        `tag ${REPO}:latest ${lock}`,
        `up ${lock}`,
        `run settle ${lock}`,
        `stop ${lock}`,
        `run restore ${lock}`,
      ]),
    );
  });

  it('the real engine waits for the lock while another holder (the watchdog) has it, and says it holds it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccsu-lock-'));
    const lock = join(dir, 'target.lock');
    expect(underLock('docker', ['tag', 'a', 'b'], null, 1000)).toEqual({ file: 'docker', args: ['tag', 'a', 'b'] });
    const holder = spawn('flock', [lock, 'sleep', '1.5'], { stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const started = Date.now();
    const result = await dockerEngine('docker').run(
      { name: 'check', argv: ['sh', '-c', 'echo "held=$CC_DEPLOY_LOCK_HELD"'], timeoutMs: 10_000 },
      {},
      { lock },
    );
    const waited = Date.now() - started;
    holder.kill();
    expect(result.code).toBe(0);
    expect(result.output.trim()).toBe(`held=${lock}`);
    expect(waited).toBeGreaterThanOrEqual(900);
    // The control: without the lock the same command does not wait.
    const free = Date.now();
    const holder2 = spawn('flock', [lock, 'sleep', '1.5'], { stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await dockerEngine('docker').run({ name: 'check', argv: ['true'], timeoutMs: 10_000 }, {});
    holder2.kill();
    expect(Date.now() - free).toBeLessThan(900);
  });
});

describe('the journal', () => {
  it("an older runner's journal gains deployed_at from its passed health gates", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccsu-old-'));
    const path = join(dir, 'journal.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE jobs (id TEXT PRIMARY KEY, target_id TEXT NOT NULL, version TEXT NOT NULL,
      approval_id TEXT NOT NULL UNIQUE, request TEXT NOT NULL, classification TEXT NOT NULL, status TEXT NOT NULL,
      reason TEXT, previous_version TEXT, snapshot_path TEXT, confirm_at TEXT, rollback_requested INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE steps (job_id TEXT NOT NULL, ord INTEGER NOT NULL, name TEXT NOT NULL, phase TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, started_at TEXT, ended_at TEXT, detail TEXT, data TEXT,
      PRIMARY KEY (job_id, ord));
      INSERT INTO jobs VALUES ('00000000-0000-4000-8000-000000000001','app','v2','a1','{}','{}','deployed',NULL,'v1','/s',NULL,0,'t','t');
      INSERT INTO jobs VALUES ('00000000-0000-4000-8000-000000000002','app','v3','a2','{}','{}','running',NULL,'v2','/s',NULL,0,'t','t');
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000001',0,'restart','deploy','done',1,'s','e',NULL,NULL);
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000001',1,'health-gate','deploy','done',1,'s','2026-11-01T00:00:00.000Z',NULL,NULL);
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000002',0,'restart','deploy','done',1,'s','e',NULL,NULL);
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000002',1,'health-gate','deploy','running',1,'s',NULL,NULL,NULL);
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000002',2,'place-new','deploy','done',1,'s','e',NULL,NULL);
      INSERT INTO jobs VALUES ('00000000-0000-4000-8000-000000000003','app','v4','a3','{}','{}','running',NULL,'v3','/s',NULL,0,'t','t');
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000003',0,'snapshot','deploy','done',1,'s','e',NULL,NULL);
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000003',1,'tag-rollback','deploy','pending',0,NULL,NULL,NULL,NULL);
      INSERT INTO jobs VALUES ('00000000-0000-4000-8000-000000000004','app','v5','a4','{}','{}','running',NULL,'v4',NULL,NULL,0,'t','t');
      INSERT INTO steps VALUES ('00000000-0000-4000-8000-000000000004',0,'pre-gate:build','deploy','running',1,'s',NULL,NULL,NULL);`);
    old.close();
    const journal = new Journal(path);
    expect(journal.job('00000000-0000-4000-8000-000000000001')?.deployedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(journal.job('00000000-0000-4000-8000-000000000002')?.deployedAt).toBeNull();
    journal.close();
    // What a tool outside the runner reads (the watchdog's forced-command rollback): the same rule.
    const rule = (n: number, restores = true) =>
      jobFacts(path, `00000000-0000-4000-8000-00000000000${String(n)}`, { restores })?.rule;
    // Deployed, cannot be undone: a person chooses. Never an automatic image rollback (old binary, new schema).
    expect(rule(1)).toBe('ask');
    expect(jobFacts(path, '00000000-0000-4000-8000-000000000001', { restores: true })?.restoreAllowed).toBe(false);
    // Started, never deployed: restore. Without a restore command: images only.
    expect(rule(2)).toBe('restore');
    expect(jobFacts(path, '00000000-0000-4000-8000-000000000002', { restores: true })?.restoreAllowed).toBe(true);
    expect(rule(2, false)).toBe('image');
    // A cold snapshot stopped the target, no image moved: start it as it is (a retag would downgrade).
    expect(rule(3)).toBe('start');
    expect(jobFacts(path, '00000000-0000-4000-8000-000000000003', { restores: true })?.imagesMoved).toBe(false);
    // Still building: nothing changed, nothing to undo.
    expect(rule(4)).toBe('nothing');
    expect(jobFacts(path, '00000000-0000-4000-8000-000000000004', { restores: true })?.changed).toBe(false);
    expect(jobFacts(path, '00000000-0000-4000-8000-000000000009', { restores: true })).toBeNull();
  });
});

describe('the status page offers the choice', () => {
  it('shows both choices for a live deploy that cannot be undone, and takes only a real one', async () => {
    const secret = Buffer.from('status-page-secret-0123');
    const h = make({ target: restoring() });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    h.executor.rollback(job.id, 'watchdog', 'went quiet');
    const server = createStatusServer({
      runnerId: 'runner-test',
      executor: h.executor,
      journal: h.journal,
      users: [{ name: 'owner', secret }],
      secureCookie: false,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
      const login = await fetch(`${base}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ user: 'owner', code: totp(secret, Date.now()) }).toString(),
      });
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
      const page = await (await fetch(`${base}/`, { headers: { cookie } })).text();
      expect(page).toContain('Roll back and restore the copy from');
      expect(page).toContain('Roll back the image only');
      const csrf = /const CSRF="([^"]+)"/.exec(page)?.[1] ?? '';
      const view = (await (await fetch(`${base}/api/jobs/${job.id}`, { headers: { cookie } })).json()) as {
        rollbackChoice: { snapshotPath: string } | null;
      };
      expect(view.rollbackChoice?.snapshotPath).toBe(h.journal.job(job.id)?.snapshotPath);
      const press = (body: unknown) =>
        fetch(`${base}/api/jobs/${job.id}/rollback`, {
          method: 'POST',
          headers: { cookie, 'x-csrf': csrf, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      expect((await press({ mode: 'everything' })).status).toBe(400);
      const plain = await press({ why: 'the old button' });
      expect(plain.status).toBe(409);
      expect(((await plain.json()) as { code: string }).code).toBe('choice_needed');
      expect((await press({ mode: 'image' })).status).toBe(200);
      expect(await settle(h, job.id)).toBe('rolled_back');
      expect(h.journal.recentActions(20).find((a) => a.action === 'rollback.image')?.actor).toBe('status:owner');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('review fixes', () => {
  const secret = base32Decode('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  const users = [{ name: 'owner', secret }];
  const refusal = (fn: () => unknown): string => {
    try {
      fn();
      return 'admitted';
    } catch (error) {
      return error instanceof Refusal ? error.code : String(error);
    }
  };
  const codeTarget = () =>
    restoring({ requireCode: true, preGates: [{ name: 'build', argv: ['fail'], timeoutMs: 1000 }] });

  async function abortedJob(h: Harness): Promise<string> {
    await live(h.site, 'v1');
    h.site.load('v2');
    const r = request('v2', { plan: DROP });
    const job = h.executor.admit({ ...r, acceptance: { ...r.acceptance, code: totp(secret, Date.now()) } });
    expect(await settle(h, job.id)).toBe('aborted');
    return job.id;
  }

  it("the hub's retry of an aborted deploy on a code target needs a fresh code; the status page's needs none", async () => {
    const h = make({ target: codeTarget(), codeUsers: users });
    const id = await abortedJob(h);
    expect(refusal(() => h.executor.retry(id, 'hub:agent'))).toBe('code_required');
    expect(refusal(() => h.executor.retry(id, 'hub:agent', { by: 'hub', code: '000000' }))).toMatch(/code_wrong/);
    expect(h.journal.job(id)?.status).toBe('aborted');
    // A person signed in on the status page (two factors): no further code.
    expect(h.executor.retry(id, 'status:owner', { by: 'person' }).status).toBe('running');
    expect(await settle(h, id)).toBe('aborted');
    // A fresh code through the hub: the person typed it again on the card.
    const fresh = totp(secret, Date.now() + 30_000);
    expect(h.executor.retry(id, 'hub:owner', { by: 'hub', code: fresh }).status).toBe('running');
    await settle(h, id);
  });

  it('mutant retry-without-code: the hub restarts an aborted deploy with no code', async () => {
    const h = make({ target: codeTarget(), codeUsers: users, Executor: RetryWithoutCode });
    const id = await abortedJob(h);
    expect(h.executor.retry(id, 'hub:agent').status).toBe('running');
    await settle(h, id);
  });

  it('a target without requireCode keeps retrying through the hub as before', async () => {
    const h = make({ target: restoring({ preGates: [{ name: 'build', argv: ['fail'], timeoutMs: 1000 }] }) });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('aborted');
    expect(h.executor.retry(job.id, 'hub:owner').status).toBe('running');
    await settle(h, job.id);
  });

  it('a failure after the cold snapshot brings the old version back up, never leaves the target stopped', async () => {
    for (const Executor of [DeployExecutor, SnapshotNotAChange]) {
      const h = make({ target: restoring(), Executor });
      await live(h.site, 'v1');
      h.site.load('v2');
      // tag-rollback fails right after the snapshot (which stops the target to copy it cold); no image has moved.
      h.site.tagFails.add(`${REPO}:rollback`);
      const job = h.executor.admit(request('v2', { plan: DROP }));
      const ups = h.site.composeUps;
      const status = await settle(h, job.id);
      if (Executor === DeployExecutor) {
        expect(status).toBe('rolled_back');
        expect(steps(h, job.id)).toContain('rollback-restart:done');
        expect(h.site.composeUps).toBe(ups + 1);
        expect(h.site.serving).toBe('v1');
      } else {
        expect(status).toBe('aborted');
        expect(h.site.composeUps).toBe(ups);
      }
    }
  });

  it("the watchdog hears the runner's rule and when the first changing step began", async () => {
    const h = make({ target: restoring() });
    await live(h.site, 'v1');
    h.site.load('v2');
    const job = h.executor.admit(request('v2', { plan: DROP }));
    expect(await settle(h, job.id)).toBe('deployed');
    const seen = h.executor.watchView().jobs.find((j) => j.id === job.id);
    expect(seen?.rule).toBe('ask');
    const snapshotStart = h.journal.steps(job.id).find((s) => s.name === 'snapshot')?.startedAt;
    expect(seen?.changedAt).toBe(snapshotStart);
    const g = make({ target: target({ preGates: [] }) });
    await live(g.site, 'v1');
    g.site.load('v2');
    const plain = g.executor.admit(request('v2'));
    expect(await settle(g, plain.id)).toBe('deployed');
    const placed = g.journal.steps(plain.id).find((s) => s.name === 'place-new')?.startedAt;
    expect(g.executor.watchView().jobs.find((j) => j.id === plain.id)).toMatchObject({
      rule: 'image',
      changedAt: placed,
    });
  });
});

describe('the rollback rule: a cold snapshot that was attempted is a change', () => {
  it('counts an attempted snapshot on a target that restores (so stopping there rolls back, never leaves it down)', async () => {
    const { changedFacts, rollbackRuleOf } = await import('../../../deploy-runner/src/rollback-rule.ts');
    const failed = [{ name: 'snapshot', phase: 'deploy' as const, status: 'failed' as const, attempts: 1 }];
    expect(changedFacts(failed, true)).toBe(true);
    expect(rollbackRuleOf({ canRestore: true, snapshotPath: '/s', deployedAt: null, steps: failed })).toBe('start');
    // The controls: a target without restore (a hot snapshot never stops it), and a snapshot never attempted.
    expect(changedFacts(failed, false)).toBe(false);
    expect(changedFacts([{ name: 'snapshot', phase: 'deploy', status: 'pending', attempts: 0 }], true)).toBe(false);
  });
});
