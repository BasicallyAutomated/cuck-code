/**
 * The status page's own sign-in and buttons (deploy-runner/status/server.ts) over real HTTP, and both outside alert
 * channels (deploy-runner/src/alerts) delivering to stand-in receivers, with a failed push retried from the outbox.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { AlertOutbox } from '../../../deploy-runner/src/alerts/outbox.ts';
import { sendMail } from '../../../deploy-runner/src/alerts/smtp.ts';
import { createStatusServer } from '../../../deploy-runner/status/server.ts';
import { totp } from '../../../deploy-runner/status/totp.ts';
import { messageText, pushReceiver, smtpReceiver } from '../../../scripts/verify/lib/self-deploy-receivers.ts';
import { harness, REPO, request, type Harness } from './fakes.ts';

const SECRET = Buffer.from('status-page-secret-0123');
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function statusServer(): Promise<{ base: string; h: Harness; server: Server; clock: { ms: number } }> {
  const h = harness();
  const clock = { ms: Date.now() };
  const server = createStatusServer({
    runnerId: 'runner-test',
    executor: h.executor,
    journal: h.journal,
    users: [{ name: 'owner', secret: SECRET }],
    secureCookie: false,
    now: () => clock.ms,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(async () => {
    h.executor.stop();
    await h.executor.idle();
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
    h.journal.close();
  });
  return { base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, h, server, clock };
}

const signIn = (base: string, user: string, code: string): Promise<Response> =>
  fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ user, code }).toString(),
  });

describe('status page', () => {
  it('refuses everyone without its own sign-in, and a code once used', async () => {
    const { base, h, clock } = await statusServer();
    expect((await fetch(`${base}/api/state`)).status).toBe(401);
    expect((await fetch(`${base}/`, { redirect: 'manual' })).headers.get('location')).toBe('/login');
    expect((await fetch(`${base}/api/targets/app/restart`, { method: 'POST' })).status).toBe(401);
    // A cookie that is not a session (a hub session cookie, say) opens nothing.
    expect((await fetch(`${base}/api/state`, { headers: { cookie: 'ccdeploy=made-up; session=hub' } })).status).toBe(
      401,
    );
    expect((await signIn(base, 'owner', '000000')).status).toBe(401);
    const code = totp(SECRET, clock.ms);
    const ok = await signIn(base, 'owner', code);
    expect(ok.status).toBe(303);
    const cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(cookie).toMatch(/^ccdeploy=/);
    expect((await fetch(`${base}/api/state`, { headers: { cookie } })).status).toBe(200);
    expect((await signIn(base, 'owner', code)).status).toBe(401); // the same code twice
    const actions = h.journal.recentActions(10).map((a) => a.action);
    expect(actions).toContain('status.signin');
    expect(actions).toContain('status.signin.refused');
  });

  it('locks a name after five wrong codes', async () => {
    const { base, clock } = await statusServer();
    for (let i = 0; i < 5; i += 1) expect((await signIn(base, 'owner', '111111')).status).toBe(401);
    const locked = await signIn(base, 'owner', totp(SECRET, clock.ms));
    expect(locked.status).toBe(401);
    expect(await locked.text()).toMatch(/Too many tries/);
  });

  it('needs the page token for a button, and logs every action', async () => {
    const { base, h, clock } = await statusServer();
    h.site.load('v1');
    h.site.images.set(`${REPO}:latest`, h.site.images.get(`${REPO}:v1`) ?? '');
    await h.site.engine().composeUp({ project: 'x', files: [], cwd: '/', services: [] });
    h.site.load('v2');
    const job = h.executor.admit(request('v2'));
    await h.executor.drive(job.id);
    const ok = await signIn(base, 'owner', totp(SECRET, clock.ms));
    const cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const page = await (await fetch(`${base}/`, { headers: { cookie } })).text();
    const csrf = /const CSRF="([^"]+)"/.exec(page)?.[1] ?? '';
    expect(csrf).not.toBe('');
    const without = await fetch(`${base}/api/jobs/${job.id}/rollback`, { method: 'POST', headers: { cookie } });
    expect(without.status).toBe(403);
    const rolled = await fetch(`${base}/api/jobs/${job.id}/rollback`, {
      method: 'POST',
      headers: { cookie, 'x-csrf': csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ why: 'test' }),
    });
    expect(rolled.status).toBe(200);
    await h.executor.idle();
    expect(h.journal.job(job.id)?.status).toBe('rolled_back');
    const view = (await (await fetch(`${base}/api/jobs/${job.id}`, { headers: { cookie } })).json()) as {
      log: unknown[];
    };
    expect(view.log.length).toBeGreaterThan(0);
    const actions = h.journal.recentActions(20);
    expect(actions.find((a) => a.action === 'rollback')?.actor).toBe('status:owner');
    expect(actions.some((a) => a.action === 'status.csrf.refused')).toBe(true);
  });
});

describe('outside alerts', () => {
  it('delivers through HTTP push and SMTP, and retries a push that failed', async () => {
    const push = await pushReceiver();
    const smtp = await smtpReceiver();
    closers.push(
      () => push.close(),
      () => smtp.close(),
    );
    push.status = 503;
    const db = new DatabaseSync(':memory:');
    closers.push(() => {
      db.close();
    });
    const outbox = new AlertOutbox(
      db,
      [
        { kind: 'http', url: push.url },
        {
          kind: 'smtp',
          host: '127.0.0.1',
          port: smtp.port,
          security: 'none',
          from: 'runner@example.test',
          to: ['owner@example.test'],
          allowSelfSigned: false,
        },
      ],
      () => undefined,
    );
    outbox.raise({
      severity: 'critical',
      title: 'Rolling back App v2',
      body: 'the gate failed',
      source: 'runner-test',
      targetId: 'app',
      jobId: null,
    });
    await outbox.pump();
    expect(push.received).toHaveLength(0);
    expect(smtp.messages).toHaveLength(1);
    expect(messageText(smtp.messages[0]?.data ?? '').subject).toBe('[critical] Rolling back App v2');
    expect(messageText(smtp.messages[0]?.data ?? '').body).toMatch(/the gate failed/);
    push.status = 200;
    db.prepare('UPDATE alert_outbox SET next_at = 0').run();
    await outbox.pump();
    expect(push.received).toHaveLength(1);
    expect(push.received[0]?.body).toMatchObject({ title: 'Rolling back App v2', severity: 'critical' });
    expect(outbox.pending()).toBe(0);
  });

  it('refuses to send a mail password without TLS', async () => {
    const smtp = await smtpReceiver();
    closers.push(() => smtp.close());
    await expect(
      sendMail(
        {
          host: '127.0.0.1',
          port: smtp.port,
          security: 'none',
          user: 'u',
          password: 'p',
          from: 'a@b.test',
          to: ['c@d.test'],
          allowSelfSigned: false,
        },
        's',
        'b',
      ),
    ).rejects.toThrow(/without TLS/);
  });
});
