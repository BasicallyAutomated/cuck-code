/**
 * verify-self-deploy's checks (the runner legs of DESIGN.md § Verification › verify-self-deploy). Each runs
 * on a fresh throwaway site with a real Docker engine and real child processes, once as built (it must pass) and
 * once with its mutant (it must fail). The negative control is separate: the same deploy run inside a hub request
 * with no runner, killed the same way, must be left half done.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { NonceCache, signRequest, signResponse, verifyRequest } from '../../../deploy-runner/src/channel.ts';
import { RunnerRefused } from '../../../deploy-runner/src/client.ts';
import type { JobView } from '../../../deploy-runner/src/types.ts';
import { totp } from '../../../deploy-runner/status/totp.ts';
import {
  imageId,
  poll,
  served,
  startChild,
  waitFor,
  writeRunnerConfig,
  writeWatchdogConfig,
  targetJson,
  freePort,
  type Run,
} from './self-deploy-fixture.ts';
import { messageText, pushReceiver, smtpReceiver } from './self-deploy-receivers.ts';
import {
  deployRequest,
  describeJob,
  hub,
  job,
  runnerChild,
  settled,
  stepRunning,
  withSite,
  type Check,
  type CheckResult,
} from './self-deploy-common.ts';
import { notReversible } from './self-deploy-not-reversible.ts';
import { SELF_UPDATE_CHECKS } from './self-deploy-self-update.ts';

export type { Check, CheckResult } from './self-deploy-common.ts';

export const CHECKS: readonly Check[] = [
  {
    id: 'hub-killed',
    claim:
      'the hub (the one who asked) is killed mid-deploy, then the runner too; the restarted runner still finishes the deploy',
    mutant: 'no-resume',
    mutantIn: 'runner',
    run: (run, mutant) =>
      withSite(run, `hk-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const files = await writeRunnerConfig(site, { settleSeconds: 4 });
        let runner = await runnerChild(files, mutant);
        children.push(runner);
        const hubSpec = path.join(site.dir, 'hub.json');
        writeFileSync(
          hubSpec,
          JSON.stringify({ url: files.apiUrl, clientId: 'hub', secret: files.hubSecret, request: deployRequest('v2') }),
        );
        const asker = startChild('hub', hubSpec);
        children.push(asker);
        const id = (await asker.waitLine(/^JOB ([0-9a-f-]{36})$/, 30_000))[1] ?? '';
        const client = hub(files);
        await stepRunning(client, id, 'post:settle', 60_000);
        await asker.kill('SIGKILL');
        await runner.kill('SIGKILL');
        const halfway = await served(site);
        runner = await runnerChild(files, mutant);
        children.push(runner);
        const view = await settled(client, id, 30_000);
        const now = await served(site);
        const ok = (view.status === 'deployed' && now === 'v2') || (view.status === 'rolled_back' && now === 'v1');
        return {
          ok,
          evidence: `serving ${String(halfway)} when both died; after the runner restarted: ${describeJob(view)}; serving ${String(now)}`,
        };
      }),
  },
  {
    id: 'gate-rollback',
    claim: 'a deploy whose health gate fails rolls back by itself within the set time (gate 8 s)',
    mutant: 'no-deadline',
    mutantIn: 'runner',
    run: (run, mutant) =>
      withSite(run, `gr-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const files = await writeRunnerConfig(site, { settleSeconds: 1 });
        children.push(await runnerChild(files, mutant));
        const client = hub(files);
        const started = Date.now();
        const admitted = (await client.call('POST', '/v1/jobs', deployRequest('v3broken'))) as JobView;
        // Bound: pre-gates + restart + settle + the 8 s gate + the rollback's restart and health, with slack.
        const view = await settled(client, admitted.id, 45_000);
        const seconds = (Date.now() - started) / 1000;
        const now = await served(site);
        const ok = view.status === 'rolled_back' && now === 'v1' && seconds < 45;
        return { ok, evidence: `${describeJob(view)} after ${seconds.toFixed(1)} s; serving ${String(now)}` };
      }),
  },
  {
    id: 'rollback-guard',
    claim: 'a second deploy before the first is confirmed is refused and cannot overwrite :rollback',
    mutant: 'no-guard',
    mutantIn: 'runner',
    run: (run, mutant) =>
      withSite(run, `rg-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const files = await writeRunnerConfig(site, { settleSeconds: 1 });
        children.push(await runnerChild(files, mutant));
        const client = hub(files);
        const first = (await client.call('POST', '/v1/jobs', deployRequest('v2'))) as JobView;
        const firstView = await settled(client, first.id, 60_000);
        const before = await imageId(`${site.repo}:rollback`);
        const v1 = await imageId(`${site.repo}:v1`);
        let refusal = 'admitted';
        try {
          const second = (await client.call('POST', '/v1/jobs', deployRequest('v4'))) as JobView;
          await settled(client, second.id, 60_000);
        } catch (error) {
          refusal = error instanceof RunnerRefused ? `${String(error.status)} ${error.code}` : String(error);
        }
        const after = await imageId(`${site.repo}:rollback`);
        const ok =
          firstView.status === 'deployed' && refusal === '409 rollback_unconfirmed' && before === v1 && after === v1;
        return {
          ok,
          evidence: `first ${firstView.status}; second: ${refusal}; :rollback ${before === v1 ? 'was v1' : 'was not v1'}, ${after === v1 ? 'still v1' : `now ${String(after).slice(0, 19)} (overwritten)`}`,
        };
      }),
  },
  notReversible,
  {
    id: 'watchdog-quiet',
    claim:
      'the watchdog rolls back itself when the runner goes quiet mid-deploy, alerts, and the runner records the takeover',
    mutant: 'never-quiet',
    mutantIn: 'watchdog',
    run: (run, mutant) =>
      withSite(run, `wq-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const push = await pushReceiver();
        try {
          const files = await writeRunnerConfig(site, { settleSeconds: 30, watchdogQuietMs: 6000 });
          const watchdogFile = writeWatchdogConfig(site, files, [{ kind: 'http', url: push.url }]);
          const runner = await runnerChild(files, 'none');
          children.push(runner);
          const watchdog = startChild('watchdog', watchdogFile, mutant);
          children.push(watchdog);
          await watchdog.waitLine(/^READY$/, 30_000);
          const client = hub(files);
          let id = '';
          const request = deployRequest('v2');
          await waitFor(
            async () => {
              try {
                id = ((await client.call('POST', '/v1/jobs', request)) as JobView).id;
                return true;
              } catch (error) {
                if (error instanceof RunnerRefused && error.code === 'watchdog_not_watching') return false;
                throw error;
              }
            },
            15_000,
            'the watchdog to start watching',
          );
          await stepRunning(client, id, 'post:settle', 60_000);
          // The new container takes a moment to answer after the restart (half a second's start, more on a slow
          // machine); the settle step lasts 30 s, so wait for v2 before the runner is stopped.
          const before = (
            await poll(
              () => served(site),
              (version) => version === 'v2',
              15_000,
            )
          ).value;
          runner.process.kill('SIGSTOP');
          const stoppedAt = Date.now();
          const after = (
            await poll(
              () => served(site),
              (version) => version === 'v1',
              40_000,
            )
          ).value;
          const seconds = (Date.now() - stoppedAt) / 1000;
          // The alert follows the watchdog's own check that the old version answers, so it lands after the flip:
          // wait for it (bounded), while the runner is still stopped, so it cannot be the runner's.
          const fromWatchdog = (): boolean =>
            push.received.some((r) => JSON.stringify(r.body).includes('rolled back by the watchdog'));
          const alerted = (
            await poll(
              () => Promise.resolve(fromWatchdog()),
              (arrived) => arrived,
              15_000,
            )
          ).value;
          const titles = push.received.map((r) => String((r.body as { title?: string }).title));
          runner.process.kill('SIGCONT');
          const tookOver = (view: JobView): boolean =>
            view.log.some((l) => l.text.includes('the watchdog rolled this deploy back'));
          const view = (
            await poll(
              () => job(client, id),
              (v) => v.status === 'rolled_back' && tookOver(v),
              60_000,
            )
          ).value;
          const recorded = tookOver(view);
          const ok = before === 'v2' && after === 'v1' && alerted && recorded;
          return {
            ok,
            evidence: `serving ${String(before)} when the runner stopped; ${String(after)} ${seconds.toFixed(1)} s later; watchdog alert ${alerted ? 'arrived' : 'missing'} (push titles ${JSON.stringify(titles)}); runner after SIGCONT: ${describeJob(view)}, takeover ${recorded ? 'recorded' : 'not recorded'}`,
          };
        } finally {
          await push.close();
        }
      }),
  },
  {
    id: 'outside-alert',
    claim: "the runner's rollback alert arrives at stand-in receivers over HTTP push and SMTP, not through the hub",
    mutant: 'drop-alerts',
    mutantIn: 'runner',
    run: (run, mutant) =>
      withSite(run, `oa-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const push = await pushReceiver();
        const smtp = await smtpReceiver();
        try {
          const files = await writeRunnerConfig(site, {
            settleSeconds: 1,
            alerts: [
              { kind: 'http', url: push.url },
              {
                kind: 'smtp',
                host: '127.0.0.1',
                port: smtp.port,
                security: 'none',
                from: 'runner@verify.test',
                to: ['owner@verify.test'],
              },
            ],
          });
          children.push(await runnerChild(files, mutant));
          const client = hub(files);
          const admitted = (await client.call('POST', '/v1/jobs', deployRequest('v3broken'))) as JobView;
          const view = await settled(client, admitted.id, 60_000);
          try {
            await waitFor(() => push.received.length >= 2 && smtp.messages.length >= 2, 15_000, 'alerts');
          } catch {
            // reported below
          }
          const pushTitles = push.received.map((r) => String((r.body as { title?: string }).title));
          const mailSubjects = smtp.messages.map((m) => messageText(m.data).subject);
          const ok =
            view.status === 'rolled_back' &&
            pushTitles.some((t) => t.startsWith('Rolling back')) &&
            mailSubjects.some((s) => s.includes('Rolling back'));
          return {
            ok,
            evidence: `${view.status}; push received ${JSON.stringify(pushTitles)}; mail received ${JSON.stringify(mailSubjects)}`,
          };
        } finally {
          await push.close();
          await smtp.close();
        }
      }),
  },
  {
    id: 'status-signin',
    claim:
      "the status page refuses anyone without its own sign-in (no cookie, a made-up cookie, the hub's own HMAC credential), and opens on an authenticator code",
    mutant: 'open-status',
    mutantIn: 'runner',
    run: (run, mutant) =>
      withSite(run, `ss-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
        const files = await writeRunnerConfig(site, { settleSeconds: 1 });
        children.push(await runnerChild(files, mutant));
        const state = `${files.statusUrl}/api/state`;
        const plain = (await fetch(state)).status;
        const madeUp = (await fetch(state, { headers: { cookie: 'ccdeploy=made-up-session; cc_session=hub' } })).status;
        const hmac = (
          await fetch(state, { headers: { ...signRequest('hub', files.hubSecret, 'GET', '/api/state', '') } })
        ).status;
        const button = (await fetch(`${files.statusUrl}/api/targets/app/restart`, { method: 'POST' })).status;
        const login = await fetch(`${files.statusUrl}/login`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ user: 'owner', code: totp(files.totpSecret, Date.now()) }).toString(),
        });
        const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
        const signedIn = (await fetch(state, { headers: { cookie } })).status;
        const ok =
          plain === 401 && madeUp === 401 && hmac === 401 && button === 401 && login.status === 303 && signedIn === 200;
        return {
          ok,
          evidence: `no cookie ${String(plain)}, made-up cookie ${String(madeUp)}, hub HMAC ${String(hmac)}, Restart unsigned ${String(button)}; sign-in ${String(login.status)}, then ${String(signedIn)}`,
        };
      }),
  },
  ...SELF_UPDATE_CHECKS,
];

/** A stand-in hub audit endpoint (HMAC both ways, as server/features/deploys serves it), off until started. */
export async function auditReceiver(
  secret: string,
): Promise<{ url: string; rows: unknown[]; start(): Promise<void>; close(): Promise<void> }> {
  const port = await freePort();
  const rows: unknown[] = [];
  const nonces = new NonceCache();
  let server: Server | null = null;
  return {
    url: `http://127.0.0.1:${String(port)}/v1/deploys/runner-audit`,
    rows,
    start: () =>
      new Promise((resolve) => {
        server = createServer((request, response) => {
          const chunks: Buffer[] = [];
          request.on('data', (c: Buffer) => chunks.push(c));
          request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            const verdict = verifyRequest(
              request.headers,
              new Map([['hub', secret]]),
              request.method ?? 'GET',
              request.url ?? '/',
              body,
              nonces,
            );
            if (!verdict.ok) {
              response.writeHead(401);
              response.end();
              return;
            }
            rows.push(...(JSON.parse(body) as { actions: unknown[] }).actions);
            const text = JSON.stringify({ copied: rows.length });
            response.writeHead(200, {
              'content-type': 'application/json',
              'x-cc-mac': signResponse('hub', secret, verdict.nonce, 200, text),
            });
            response.end(text);
          });
        });
        server.listen(port, '127.0.0.1', () => {
          resolve();
        });
      }),
    close: () =>
      new Promise((resolve) => {
        if (server === null) resolve();
        else
          server.close(() => {
            resolve();
          });
      }),
  };
}

/** The audit copy: status-page actions reach the hub's audit once the hub answers (no mutant: an extra leg). */
export async function auditCopyLeg(run: Run): Promise<CheckResult> {
  return withSite(run, 'ac', async (site, children) => {
    const files0 = await writeRunnerConfig(site, { settleSeconds: 1 });
    const receiver = await auditReceiver(files0.hubSecret);
    try {
      // Rewrite the config with the audit endpoint and the same secrets.
      const config = JSON.parse(readFileSync(files0.configPath, 'utf8')) as Record<string, unknown>;
      config['audit'] = { url: receiver.url, clientId: 'hub' };
      writeFileSync(files0.configPath, JSON.stringify(config));
      children.push(await runnerChild(files0, 'none'));
      const login = await fetch(`${files0.statusUrl}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ user: 'owner', code: totp(files0.totpSecret, Date.now()) }).toString(),
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const whileDown = receiver.rows.length;
      await receiver.start();
      try {
        await waitFor(
          () => receiver.rows.some((r) => (r as { action?: string }).action === 'status.signin'),
          30_000,
          'the audit copy',
        );
      } catch {
        // reported below
      }
      const ok =
        login.status === 303 &&
        whileDown === 0 &&
        receiver.rows.some((r) => (r as { action?: string }).action === 'status.signin');
      return {
        ok,
        evidence: `sign-in ${String(login.status)}; rows at the hub while it was down: ${String(whileDown)}; after it came up: ${JSON.stringify(receiver.rows.map((r) => (r as { action?: string }).action))}`,
      };
    } finally {
      await receiver.close();
    }
  });
}

/**
 * The NEGATIVE CONTROL: the same deploy driven from inside a hub request (no runner), and the hub killed at the same
 * step. Passes when the deploy is left half done: `:latest` already moved, the job still "running" in a journal
 * nobody reads, the target lock held, and nothing finishing or rolling it back.
 */
export async function negativeControl(run: Run): Promise<CheckResult> {
  return withSite(run, 'nc', async (site, children) => {
    const port = await freePort();
    const spec = path.join(site.dir, 'inproc.json');
    const journalPath = path.join(site.dir, 'inproc.db');
    writeFileSync(
      spec,
      JSON.stringify({
        port,
        journalPath,
        shipLogDir: path.join(site.dir, 'inproc-ship'),
        target: targetJson(site, 4, path.join(site.dir, 'snap')),
        request: deployRequest('v2'),
      }),
    );
    const hubProcess = startChild('inproc-hub', spec);
    children.push(hubProcess);
    await hubProcess.waitLine(/^READY$/, 30_000);
    void fetch(`http://127.0.0.1:${String(port)}/deploy`, { method: 'POST' }).catch(() => undefined);
    const id = (await hubProcess.waitLine(/^JOB ([0-9a-f-]{36})$/, 30_000))[1] ?? '';
    await waitFor(
      async () => {
        const view = (await (await fetch(`http://127.0.0.1:${String(port)}/job/${id}`)).json()) as JobView;
        return view.steps.some((s) => s.name === 'post:settle' && s.status === 'running');
      },
      60_000,
      'the in-process deploy reaching post:settle',
    );
    await hubProcess.kill('SIGKILL');
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(journalPath);
    const row = db.prepare('SELECT status FROM jobs WHERE id = ?').get(id) as { status?: string } | undefined;
    const lock = db.prepare('SELECT job_id FROM locks WHERE target_id = ?').get('app') as
      { job_id?: string } | undefined;
    const steps = db.prepare('SELECT name, status FROM steps WHERE job_id = ? ORDER BY ord').all(id) as {
      name: string;
      status: string;
    }[];
    db.close();
    const latest = await imageId(`${site.repo}:latest`);
    const v2 = await imageId(`${site.repo}:v2`);
    const halfDone =
      row?.status === 'running' && lock?.job_id === id && latest === v2 && steps.some((s) => s.status === 'pending');
    return {
      ok: halfDone,
      evidence: `15 s after the hub died: job ${String(row?.status)}, lock ${lock?.job_id === id ? 'still held' : 'free'}, :latest ${latest === v2 ? 'moved to v2' : 'not moved'}, serving ${String(await served(site))}; steps ${steps.map((s) => `${s.name}:${s.status}`).join(', ')}`,
    };
  });
}
