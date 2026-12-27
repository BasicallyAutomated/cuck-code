/**
 * Two fixes behind verify-self-deploy's red legs (A3.20, A3.21):
 *  - the snapshot step makes its own folder, and a snapshot that fails (or writes nothing) stops a not-reversible
 *    deploy before anything changes;
 *  - an alert raised while the outbox is in the middle of a pass is sent by a second pass at once, not left for
 *    the next timer tick (the watchdog's "rolled back" alert followed its "gone quiet" one by under a second).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { AlertOutbox, type Sender } from '../../../deploy-runner/src/alerts/outbox.ts';
import { DeployExecutor } from '../../../deploy-runner/src/executor.ts';
import { harness, REPO, request, target, type Harness } from './fakes.ts';

const open: Harness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) {
    h.executor.stop();
    await h.executor.idle();
    h.journal.close();
  }
});

const PLAN = { schemaSql: 'ALTER TABLE items DROP COLUMN legacy;' };

async function deploy(h: Harness): Promise<string> {
  h.site.load('v1');
  h.site.images.set(`${REPO}:latest`, h.site.images.get(`${REPO}:v1`) ?? '');
  await h.site.engine().composeUp({ project: 'x', files: [], cwd: '/', services: [] });
  h.site.load('v2');
  const job = h.executor.admit(request('v2', { plan: PLAN }));
  await h.executor.drive(job.id);
  await h.executor.idle();
  return job.id;
}

describe('the snapshot step', () => {
  it('makes the snapshot folder itself (a fresh machine has none), then deploys', async () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'ccdeploy-')), 'not', 'there', 'yet');
    const h = harness({ target: target({}, folder) });
    open.push(h);
    const id = await deploy(h);
    expect(h.journal.job(id)?.status).toBe('deployed');
    expect(h.journal.job(id)?.snapshotPath?.startsWith(folder)).toBe(true);
  });

  it('a snapshot that fails stops the deploy before anything changes', async () => {
    const h = harness({
      target: target({ snapshot: { name: 'snapshot', argv: ['fail', '{snapshotPath}'], timeoutMs: 1000 } }),
    });
    open.push(h);
    const id = await deploy(h);
    expect(h.journal.job(id)?.status).toBe('aborted');
    expect(h.journal.steps(id).find((s) => s.name === 'snapshot')?.status).toBe('failed');
    expect(h.site.serving).toBe('v1');
    expect(h.site.images.get(`${REPO}:latest`)).toBe(h.site.images.get(`${REPO}:v1`));
    expect(h.journal.lockOf('app')).toBeNull();
  });

  it('mutant: counting a failed snapshot as taken lets the deploy through (what the rule stops)', async () => {
    class Ignored extends DeployExecutor {
      protected override snapshotHolds(): boolean {
        return true;
      }
    }
    const h = harness({
      Executor: Ignored,
      target: target({ snapshot: { name: 'snapshot', argv: ['fail', '{snapshotPath}'], timeoutMs: 1000 } }),
    });
    open.push(h);
    const id = await deploy(h);
    expect(h.journal.job(id)?.status).toBe('deployed');
  });
});

describe('the alert outbox', () => {
  it('sends an alert raised during a pass right after it, without waiting for the timer', async () => {
    const db = new DatabaseSync(':memory:');
    const sent: string[] = [];
    let release: () => void = () => undefined;
    const first = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sender: Sender = async (_channel, alert) => {
      if (alert.title === 'gone quiet') await first;
      sent.push(alert.title);
    };
    const outbox = new AlertOutbox(db, [{ kind: 'http', url: 'http://push.test/x' }], () => undefined, sender);
    const base = { severity: 'warning', body: '', source: 'watchdog', targetId: null, jobId: null } as const;
    outbox.raise({ ...base, title: 'gone quiet' });
    outbox.raise({ ...base, title: 'rolled back by the watchdog' });
    release();
    await outbox.settled();
    // No `start()`: there is no timer at all, so only the second pass can have sent it.
    expect(sent).toEqual(['gone quiet', 'rolled back by the watchdog']);
    expect(outbox.pending()).toBe(0);
    db.close();
  });
});
