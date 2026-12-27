/**
 * verify-self-deploy's legs for a target that updates ITSELF (docs/deploy-runner.md § Updating the app itself), each
 * against a real Docker engine and a throwaway compose project, once as built and once with its mutant:
 *
 *   restore-before-deployed          a failed gate after a not-reversible deploy stops the target, restores the
 *                                    snapshot (the data the new version changed comes back), then the old images
 *   no-auto-restore-after-deployed   the same deploy gone live and then unhealthy is never restored by itself: it
 *                                    waits for a person, who restores it from the status page
 *   code-required                    a request with the hub's own secret but no authenticator code is refused; a
 *                                    right code deploys once and never twice
 *   retry-needs-code                 the hub's retry of an aborted deploy on such a target needs a fresh code too (the
 *                                    hub's secret alone never starts a deploy again)
 *   tls-pin                          health checks over HTTPS with the deployment's own certificate pass with its pin
 *                                    and refuse an impostor's before sending it anything
 *   plan-file                        the plan-check pre-gate gets the request's plan and re-derives it from a real git
 *                                    repository: a hidden migration, a commit off the branch or a branch named like
 *                                    the asked-for commit stops before any change
 *   lock-shared-with-watchdog        nothing that changes the target runs while another holder (the watchdog's
 *                                    rollback) has the target's lock
 */
import { execFileSync, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import path from 'node:path';
import { RunnerRefused, type RunnerClient } from '../../../deploy-runner/src/client.ts';
import { deriveSelfPlan, buildIdOf } from '../../../deploy-runner/src/self-plan.ts';
import { gitPort } from '../../../deploy-runner/src/self-plan-git.ts';
import { checkHealth } from '../../../deploy-runner/src/health.ts';
import { pinOf } from '../../../deploy-runner/src/tls-pin.ts';
import type { DeployRequest, JobView } from '../../../deploy-runner/src/types.ts';
import { totp } from '../../../deploy-runner/status/totp.ts';
import {
  deployRequest,
  describeJob,
  hub,
  job,
  runnerChild,
  settled,
  withSite,
  type Check,
  type CheckResult,
} from './self-deploy-common.ts';
import {
  docker,
  freePort,
  poll,
  ROOT,
  served,
  waitFor,
  writeRunnerConfig,
  type Run,
  type Site,
} from './self-deploy-fixture.ts';
import { pushReceiver } from './self-deploy-receivers.ts';

const DROP = { schemaSql: 'ALTER TABLE "Item" DROP COLUMN "legacy";' };

/** The site's data folder: one file the "migration" rewrites and a restore must bring back. */
function dataDir(site: Site): string {
  const dir = path.join(site.dir, 'data');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'state'), 'v1-data\n');
  return dir;
}
const state = (site: Site): string => readFileSync(path.join(site.dir, 'data', 'state'), 'utf8').trim();

/**
 * A target that copies its data cold, restores it (refusing while the container still runs, which proves the
 * runner stopped it first), and whose post-restart step stands in for the new version's migrations.
 */
const restoringTarget =
  (site: Site, data: string) =>
  (t: Record<string, unknown>): Record<string, unknown> => ({
    ...t,
    snapshot: {
      name: 'cold-copy',
      argv: [
        'sh',
        '-c',
        'mkdir -p "$0" && cp "$1/state" "$0/state" && (cd "$0" && sha256sum state > manifest.sha256)',
        '{snapshotPath}',
        data,
      ],
      timeoutMs: 30_000,
    },
    restore: {
      name: 'cold-restore',
      argv: [
        'sh',
        '-c',
        `if [ -n "$(docker compose -p ${site.project} -f ${site.composeFile} ps -q --status running)" ]; then echo "refused: the target still runs" >&2; exit 3; fi; (cd "$0" && sha256sum -c manifest.sha256) && cp "$0/state" "$1/state"`,
        '{snapshotPath}',
        data,
      ],
      timeoutMs: 60_000,
    },
    postRestart: [
      {
        name: 'migrate',
        argv: ['sh', '-c', `echo "migrated-by-$0" > "$1/state"`, '{version}', data],
        timeoutMs: 30_000,
      },
    ],
  });

async function admitted(client: RunnerClient, request: DeployRequest): Promise<JobView | string> {
  try {
    return (await client.call('POST', '/v1/jobs', request)) as JobView;
  } catch (error) {
    return error instanceof RunnerRefused ? error.code : String(error);
  }
}

const restoreBeforeDeployed: Check = {
  id: 'restore-before-deployed',
  claim:
    'a not-reversible deploy whose gate fails stops the target, restores its snapshot (the data comes back), then moves the images back',
  mutant: 'restore-skipped',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `rb-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const data = dataDir(site);
      const files = await writeRunnerConfig(site, { settleSeconds: 1, target: restoringTarget(site, data) });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      const first = await admitted(client, deployRequest('v3broken', { plan: DROP }));
      if (typeof first === 'string') return { ok: false, evidence: `refused: ${first}` };
      const view = await settled(client, first.id, 90_000);
      const now = await served(site);
      const restored = view.steps.find((s) => s.name === 'rollback-restore')?.status === 'done';
      const ok = view.status === 'rolled_back' && restored && state(site) === 'v1-data' && now === 'v1';
      return { ok, evidence: `${describeJob(view)}; data "${state(site)}"; serving ${String(now)}` };
    }),
};

const noAutoRestoreAfterDeployed: Check = {
  id: 'no-auto-restore-after-deployed',
  claim:
    'the same deploy gone live and then unhealthy is never restored by itself: it waits for a person (an alert says so), who restores it from the status page',
  mutant: 'restore-after-deployed',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `na-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const push = await pushReceiver();
      try {
        const data = dataDir(site);
        const files = await writeRunnerConfig(site, {
          settleSeconds: 1,
          alerts: [{ kind: 'http', url: push.url }],
          target: restoringTarget(site, data),
        });
        children.push(await runnerChild(files, mutant));
        const client = hub(files);
        const first = await admitted(client, deployRequest('v2', { plan: DROP }));
        if (typeof first === 'string') return { ok: false, evidence: `refused: ${first}` };
        const deployed = await settled(client, first.id, 90_000);
        const migrated = state(site);
        // Gone live, then down: the confirmation finds it unhealthy.
        await docker(['compose', '-p', site.project, '-f', site.composeFile, 'stop', '-t', '1'], site.dir);
        await client.call('POST', `/v1/jobs/${first.id}/confirm`, { actor: 'verify' });
        const waiting = (
          await poll(
            () => job(client, first.id),
            (v) => !['deployed', 'rolling_back'].includes(v.status),
            60_000,
          )
        ).value;
        const dataWhileWaiting = state(site);
        const alerted = (
          await poll(
            () => Promise.resolve(push.received.some((r) => JSON.stringify(r.body).includes('needs a person'))),
            (yes) => yes,
            10_000,
          )
        ).value;
        // The person, on the status page: sign in, see the choice, restore.
        const login = await fetch(`${files.statusUrl}/login`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ user: 'owner', code: totp(files.totpSecret, Date.now()) }).toString(),
        });
        const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
        const page = await (await fetch(`${files.statusUrl}/`, { headers: { cookie } })).text();
        const csrf = /const CSRF="([^"]+)"/.exec(page)?.[1] ?? '';
        const seen = (await (
          await fetch(`${files.statusUrl}/api/jobs/${first.id}`, { headers: { cookie } })
        ).json()) as JobView;
        let chosen = 'not pressed';
        if (seen.rollbackChoice !== null) {
          const press = await fetch(`${files.statusUrl}/api/jobs/${first.id}/rollback`, {
            method: 'POST',
            headers: { cookie, 'x-csrf': csrf, 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'restore', why: 'verify' }),
          });
          chosen = String(press.status);
        }
        const after = await settled(client, first.id, 90_000);
        const now = await served(site);
        const ok =
          deployed.status === 'deployed' &&
          migrated === 'migrated-by-v2' &&
          waiting.status === 'failed' &&
          !waiting.steps.some((s) => s.phase === 'rollback') &&
          dataWhileWaiting === 'migrated-by-v2' &&
          alerted &&
          seen.rollbackChoice !== null &&
          chosen === '200' &&
          after.status === 'rolled_back' &&
          state(site) === 'v1-data' &&
          now === 'v1';
        return {
          ok,
          evidence: `deployed ${deployed.status} (data "${migrated}"); after the unhealthy confirmation: ${describeJob(waiting)}, data "${dataWhileWaiting}", alert ${alerted ? 'arrived' : 'missing'}; status page choice ${seen.rollbackChoice === null ? 'absent' : 'shown'}, restore pressed ${chosen}; then ${after.status}, data "${state(site)}", serving ${String(now)}`,
        };
      } finally {
        await push.close();
      }
    }),
};

const codeRequired: Check = {
  id: 'code-required',
  claim:
    "a deploy request signed with the hub's own secret but without the person's authenticator code is refused; a right code deploys once and never twice",
  mutant: 'code-ignored',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `cr-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const files = await writeRunnerConfig(site, { settleSeconds: 1, target: (t) => ({ ...t, requireCode: true }) });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      const withCode = (version: string, code: string | undefined): DeployRequest => {
        const r = deployRequest(version);
        return { ...r, acceptance: { ...r.acceptance, ...(code === undefined ? {} : { code }) } };
      };
      const describe = (a: JobView | string): string => (typeof a === 'string' ? a : `admitted (${a.status})`);
      const forged = await admitted(client, withCode('v2', undefined));
      if (typeof forged !== 'string') await settled(client, forged.id, 60_000);
      const good = totp(files.totpSecret, Date.now());
      const wrong = await admitted(client, withCode('v2', good === '000000' ? '111111' : '000000'));
      const real = await admitted(client, withCode('v2', good));
      const view = typeof real === 'string' ? null : await settled(client, real.id, 60_000);
      if (view !== null) await client.call('POST', `/v1/jobs/${view.id}/confirm`, { actor: 'verify' });
      const replay = await admitted(client, withCode('v4', good));
      if (typeof replay !== 'string') await settled(client, replay.id, 60_000);
      const stored = view === null ? '' : JSON.stringify(view.request);
      const ok =
        forged === 'code_required' &&
        wrong === 'code_wrong' &&
        view?.status === 'deployed' &&
        !stored.includes(good) &&
        replay === 'code_wrong';
      return {
        ok,
        evidence: `no code: ${describe(forged)}; wrong code: ${describe(wrong)}; right code: ${view === null ? describe(real) : view.status} (${stored.includes(good) ? 'code STORED' : 'code not stored'}); the same code again: ${describe(replay)}`,
      };
    }),
};

const retryNeedsCode: Check = {
  id: 'retry-needs-code',
  claim:
    "on a target that needs the person's code, the hub's retry of an aborted deploy is refused without a fresh code and goes on with one",
  mutant: 'retry-without-code',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `rc-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const files = await writeRunnerConfig(site, {
        settleSeconds: 1,
        target: (t) => ({
          ...t,
          requireCode: true,
          // A pre-gate that fails: the deploy stops before anything changes (aborted), as a build that broke would.
          preGates: [{ name: 'build', argv: [process.execPath, '-e', 'process.exit(1)'], timeoutMs: 30_000 }],
        }),
      });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      const r = deployRequest('v2');
      const first = await admitted(client, {
        ...r,
        acceptance: { ...r.acceptance, code: totp(files.totpSecret, Date.now()) },
      });
      if (typeof first === 'string') return { ok: false, evidence: `refused: ${first}` };
      const aborted = await settled(client, first.id, 60_000);
      const retry = async (body: Record<string, unknown>): Promise<string> => {
        try {
          const v = (await client.call('POST', `/v1/jobs/${first.id}/retry`, body)) as JobView;
          return `admitted (${v.status})`;
        } catch (error) {
          return error instanceof RunnerRefused ? error.code : String(error);
        }
      };
      const forged = await retry({ actor: 'agent' });
      const servedAfterForged = await served(site);
      const afterForged = await job(client, first.id);
      if (afterForged.status === 'running') await settled(client, first.id, 60_000);
      const withCode = await retry({ actor: 'owner', code: totp(files.totpSecret, Date.now() + 30_000) });
      const final = await settled(client, first.id, 60_000);
      const ok =
        aborted.status === 'aborted' &&
        forged === 'code_required' &&
        servedAfterForged === 'v1' &&
        withCode === 'admitted (running)' &&
        final.status === 'aborted';
      return {
        ok,
        evidence: `first deploy ${aborted.status}; the hub's retry with no code: ${forged} (serving ${String(servedAfterForged)}); with a fresh code: ${withCode}, then ${final.status}`,
      };
    }),
};

interface Cert {
  readonly key: string;
  readonly cert: string;
  readonly pin: string;
}

function makeCert(dir: string, name: string): Cert {
  const key = path.join(dir, `${name}.key`);
  const cert = path.join(dir, `${name}.crt`);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '2',
      '-subj',
      `/CN=${name}`,
    ],
    { stdio: 'ignore' },
  );
  const pem = readFileSync(cert, 'utf8');
  return { key: readFileSync(key, 'utf8'), cert: pem, pin: pinOf(new X509Certificate(pem).raw) };
}

/** The deployment's own HTTPS page in front of the site (as the app's LAN page is), counting what reaches it. */
async function httpsFront(
  site: Site,
  cert: Cert,
): Promise<{ url: string; hits: string[]; serve(cert: Cert): void; close(): Promise<void> }> {
  const port = await freePort();
  const hits: string[] = [];
  const server: Server = createServer({ key: cert.key, cert: cert.cert }, (request, response) => {
    hits.push(request.url ?? '/');
    void fetch(`${site.url}${request.url ?? '/'}`)
      .then(async (answer) => {
        response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'text/plain' });
        response.end(await answer.text());
      })
      .catch(() => {
        response.writeHead(502);
        response.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `https://127.0.0.1:${String(port)}`,
    hits,
    serve: (next) => {
      server.setSecureContext({ key: next.key, cert: next.cert });
    },
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

const tlsPin: Check = {
  id: 'tls-pin',
  claim:
    "health checks over HTTPS with the deployment's own certificate pass with its pin; with an impostor's certificate in front the gate fails without sending it anything",
  mutant: 'pin-ignored',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `tp-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const certs = path.join(site.dir, 'certs');
      mkdirSync(certs, { recursive: true });
      const own = makeCert(certs, 'own');
      const impostor = makeCert(certs, 'impostor');
      const front = await httpsFront(site, own);
      try {
        const checks = (pin: string) => [
          { kind: 'version' as const, url: `${front.url}/version`, field: 'version', tlsPin: pin },
          { kind: 'page' as const, url: `${front.url}/login`, contains: 'sign-in', tlsPin: pin },
          {
            kind: 'read' as const,
            url: `${front.url}/api/items`,
            method: 'GET' as const,
            contains: 'items',
            tlsPin: pin,
          },
        ];
        const files = await writeRunnerConfig(site, {
          settleSeconds: 1,
          target: (t) => ({
            ...t,
            health: { timeoutMs: 8000, intervalMs: 500, checks: checks(own.pin).map(({ method: _m, ...c }) => c) },
          }),
        });
        children.push(await runnerChild(files, mutant));
        const client = hub(files);
        // Its own certificate in front: the pinned gate passes, the deploy is confirmed.
        const first = await admitted(client, deployRequest('v2'));
        if (typeof first === 'string') return { ok: false, evidence: `refused: ${first}` };
        const deployed = await settled(client, first.id, 60_000);
        const confirmed = (await client.call('POST', `/v1/jobs/${first.id}/confirm`, { actor: 'verify' })) as JobView;
        // An impostor in front: the next deploy's gate must refuse it, and the impostor must see nothing.
        front.serve(impostor);
        const before = front.hits.length;
        const second = await admitted(client, deployRequest('v4'));
        if (typeof second === 'string') return { ok: false, evidence: `second refused: ${second}` };
        const atGate = (
          await poll(
            () => job(client, second.id),
            (v) => v.status !== 'running' || v.steps.some((s) => s.name === 'health-gate' && s.status === 'failed'),
            60_000,
          )
        ).value;
        const reached = front.hits.length - before;
        const gate = atGate.steps.find((s) => s.name === 'health-gate');
        const control = await checkHealth(checks(impostor.pin), null);
        // Its own certificate back, so the rollback's own health check can pass.
        front.serve(own);
        const final = await settled(client, second.id, 90_000);
        const now = await served(site);
        const ok =
          deployed.status === 'deployed' &&
          confirmed.status === 'succeeded' &&
          gate?.status === 'failed' &&
          (gate.detail ?? '').includes('not the pinned one') &&
          reached === 0 &&
          control.ok &&
          final.status === 'rolled_back' &&
          now === 'v2';
        return {
          ok,
          evidence: `own certificate: ${deployed.status}, then ${confirmed.status}; impostor in front: gate ${gate?.status ?? '?'} ("${gate?.detail ?? ''}"), requests that reached the impostor ${String(reached)}; the checks pinned to the impostor ${control.ok ? 'pass' : 'fail'} (control); then ${describeJob(final)}, serving ${String(now)}`,
        };
      } finally {
        await front.close();
      }
    }),
};

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'verify',
  GIT_AUTHOR_EMAIL: 'verify@example.test',
  GIT_COMMITTER_NAME: 'verify',
  GIT_COMMITTER_EMAIL: 'verify@example.test',
  GIT_CONFIG_NOSYSTEM: '1',
};

function gitRepo(dir: string): { base: string; next: string; side: string } {
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...GIT_ENV, HOME: dir },
    }).trim();
  const put = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  git('init', '-q', '-b', 'main');
  put('server/core/db/migrations/0001_init.sql', 'create table item (id text primary key);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  put('server/features/runs/migrations/0001_runs.sql', 'create table runs (id text primary key);\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'adds a table');
  const next = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'side');
  put('server/side.ts', 'side\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'off the branch');
  const side = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  return { base, next, side };
}

const planFile: Check = {
  id: 'plan-file',
  claim:
    "the plan-check pre-gate is handed the request's own plan and re-derives it from a real git repository: a hidden migration or a commit off the branch stops before any change; the honest plan deploys",
  mutant: 'plan-file-empty',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `pf-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const repoDir = path.join(site.dir, 'repo');
      const commits = gitRepo(repoDir);
      const builds = { base: buildIdOf(commits.base), next: buildIdOf(commits.next), side: buildIdOf(commits.side) };
      for (const version of Object.values(builds)) {
        await docker(
          [
            'build',
            '--pull=false',
            '-q',
            '--label',
            `cc.verify=${run.id}`,
            '--build-arg',
            `VERSION=${version}`,
            '-t',
            `${site.repo}:${version}`,
            '.',
          ],
          path.join(run.scratch, 'image'),
        );
      }
      await docker(['tag', `${site.repo}:${builds.base}`, `${site.repo}:latest`]);
      await docker(['compose', '-p', site.project, '-f', site.composeFile, 'up', '-d', '--no-build'], site.dir);
      await waitFor(async () => (await served(site)) === builds.base, 30_000, 'the base build serving');
      const files = await writeRunnerConfig(site, {
        settleSeconds: 1,
        target: (t) => ({
          ...t,
          preGates: [
            ...(t['preGates'] as unknown[]),
            {
              name: 'plan-check',
              argv: [
                process.execPath,
                path.join(ROOT, 'deploy-runner/plan-check.ts'),
                '--repo',
                repoDir,
                '--branch',
                'main',
                '{planFile}',
              ],
              timeoutMs: 60_000,
            },
          ],
        }),
      });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      const derive = async (to: string) => {
        const p = await deriveSelfPlan(gitPort(), { repo: repoDir, branch: 'side', from: builds.base, to });
        if (!p.ok) throw new Error(`${p.code}: ${p.message}`);
        return p.plan;
      };
      const outcome = async (version: string, plan: DeployRequest['plan'], to: string): Promise<JobView | string> => {
        const a = await admitted(client, deployRequest(version, { plan, self: { from: commits.base, to } }));
        return typeof a === 'string' ? a : settled(client, a.id, 90_000);
      };
      const status = (o: JobView | string): string => (typeof o === 'string' ? `refused ${o}` : o.status);
      const hidden = await outcome(builds.next, {}, commits.next);
      const servedAfterHidden = await served(site);
      const offBranch = await outcome(builds.side, await derive(commits.side), commits.side);
      const honestPlan = await derive(commits.next);
      // A branch named like the asked-for commit's 12 hex digits (git checkout would take it): refused.
      const shadow = commits.next.slice(0, 12);
      execFileSync('git', ['-C', repoDir, 'branch', shadow, commits.side], { env: { ...process.env, ...GIT_ENV } });
      const shadowed = await outcome(builds.next, honestPlan, commits.next);
      execFileSync('git', ['-C', repoDir, 'branch', '-D', shadow], { env: { ...process.env, ...GIT_ENV } });
      const honest = await outcome(builds.next, honestPlan, commits.next);
      const planPath =
        typeof honest === 'string' ? '' : path.join(path.dirname(files.journalPath), 'jobs', honest.id, 'plan.json');
      const written = existsSync(planPath)
        ? (JSON.parse(readFileSync(planPath, 'utf8')) as { plan: unknown; servedVersion: unknown })
        : null;
      const mode = existsSync(planPath) ? statSync(planPath).mode & 0o777 : 0;
      const reason = (o: JobView | string): string =>
        typeof o === 'string' ? o : (o.log.find((l) => l.text.includes('plan-check refused'))?.text.trim() ?? '');
      const ok =
        status(hidden) === 'aborted' &&
        servedAfterHidden === builds.base &&
        status(offBranch) === 'aborted' &&
        reason(offBranch).includes('self_not_on_main') &&
        status(shadowed) === 'aborted' &&
        reason(shadowed).includes('self_ref_shadows') &&
        status(honest) === 'deployed' &&
        (await served(site)) === builds.next &&
        JSON.stringify(written?.plan) === JSON.stringify(honestPlan) &&
        written?.servedVersion === builds.base &&
        mode === 0o600;
      return {
        ok,
        evidence: `a hidden migration: ${status(hidden)} (${reason(hidden) || '—'}), still serving ${String(servedAfterHidden)}; off the branch: ${status(offBranch)} (${reason(offBranch) || '—'}); a branch named like the commit: ${status(shadowed)} (${reason(shadowed) || '—'}); the honest plan: ${status(honest)}, serving ${String(await served(site))}; plan file ${written === null ? 'missing' : `mode ${mode.toString(8)}, plan ${JSON.stringify(written.plan) === JSON.stringify(honestPlan) ? 'as asked' : 'NOT as asked'}`}`,
      };
    }),
};

const lockShared: Check = {
  id: 'lock-shared-with-watchdog',
  claim:
    "nothing that changes the target runs while another holder (the watchdog's forced-command rollback) has the target's lock; the deploy goes on once it is free",
  mutant: 'lock-ignored',
  mutantIn: 'runner',
  run: (run, mutant) =>
    withSite(run, `ls-${mutant === 'none' ? 'b' : 'm'}`, async (site, children) => {
      const lock = path.join(site.dir, 'target.lock');
      const files = await writeRunnerConfig(site, { settleSeconds: 1, target: (t) => ({ ...t, targetLock: lock }) });
      children.push(await runnerChild(files, mutant));
      const client = hub(files);
      // The watchdog's rollback takes the same lock with the same tool.
      const holder = spawn('flock', [lock, 'sleep', '10'], { stdio: 'ignore' });
      const released = new Promise<number>((resolve) =>
        holder.once('exit', () => {
          resolve(Date.now());
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const first = await admitted(client, deployRequest('v2'));
      if (typeof first === 'string') {
        holder.kill();
        return { ok: false, evidence: `refused: ${first}` };
      }
      const servedWhileHeld: (string | null)[] = [];
      const latestWhileHeld: string[] = [];
      while (holder.exitCode === null && holder.signalCode === null) {
        servedWhileHeld.push(await served(site));
        const view = await job(client, first.id);
        latestWhileHeld.push(view.steps.find((s) => s.name === 'place-new')?.status ?? '?');
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const freeAt = await released;
      const view = await settled(client, first.id, 60_000);
      const placed = view.steps.find((s) => s.name === 'place-new');
      const placedAt = placed?.endedAt === null || placed?.endedAt === undefined ? 0 : Date.parse(placed.endedAt);
      const ok =
        servedWhileHeld.length > 0 &&
        servedWhileHeld.every((v) => v === 'v1') &&
        !latestWhileHeld.includes('done') &&
        placedAt >= freeAt - 1000 &&
        view.status === 'deployed' &&
        (await served(site)) === 'v2';
      return {
        ok,
        evidence: `while the lock was held: served ${JSON.stringify([...new Set(servedWhileHeld)])}, place-new ${JSON.stringify([...new Set(latestWhileHeld)])}; place-new finished ${String(Math.round((placedAt - freeAt) / 100) / 10)} s after the lock was free; ${describeJob(view)}`,
      };
    }),
};

export const SELF_UPDATE_CHECKS: readonly Check[] = [
  restoreBeforeDeployed,
  noAutoRestoreAfterDeployed,
  codeRequired,
  retryNeedsCode,
  tlsPin,
  planFile,
  lockShared,
];

export type { CheckResult, Run };
