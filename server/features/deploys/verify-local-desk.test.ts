/**
 * L.9 proof: the deploy desk and an outside engine in the local app (SQLite), as the person uses them.
 * The engine is a launch of server/main.ts's own setup (./testing/local-desk-child.ts: `withLocalAppSecret(loadConfig())`,
 * `startServer(config, LOCAL_MODULES)`, the desktop app's environment, a fresh app folder), with a stand-in for the
 * in-process engine's sessions (not in local mode yet, L.4 part 3). The deploy runner is the REAL runner (its journal,
 * executor and HMAC API) over a pretend machine (../incidents/testing/fake-target.ts): nothing is deployed anywhere.
 *
 *   settings      the targets are app settings (PUT /v1/deploys/settings), the runner's secret never echoed
 *   unknown       a target that is not in the settings is refused before any card; the runner is never asked
 *   declined      the local person (no CUCK_DEPLOY_ASKERS) files a card; declined on the Approvals card: nothing starts
 *   accepted      a card accepted on the Approvals card hands the deploy to the detached runner, which puts it live;
 *                 the hand-over and the outcome are posted in the session that asked
 *   engine        a Claude Code run (the stand-in `claude` binary, the project's subscription) writes its reported cost
 *                 on the ledger, marked reported by the engine and not billed
 *
 * Mutant: the desk with its card bypassed (`cardBypassed`) is caught by the declined check: the runner gets a job.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { AiAccount, ApprovalRequest, CursorPage, LedgerPage } from '../../../src/api/contract/index.ts';
import { RunnerClient } from '../../../deploy-runner/src/client.ts';
import type { JobRecord } from '../../../deploy-runner/src/types.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { startFakeTarget, type FakeTarget } from '../incidents/testing/fake-target.ts';
import { launch, launcherEnv, running, type Engine, type Line } from './testing/launch.ts';

const CHILD = join(import.meta.dirname, 'testing', 'local-desk-child.ts');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One deploy request from a turn of `sessionId`; the child's answer. */
async function request(engine: Engine, sessionId: string, targetId: string, version: string): Promise<Line> {
  const id = randomUUID();
  engine.send({ op: 'request', id, sessionId, targetId, version, why: `ship ${version}` });
  const line = await engine.line((l) => l['id'] === id);
  return line['answer'] as Line;
}

async function pendingDeployCards(engine: Engine): Promise<ApprovalRequest[]> {
  const page = (await engine.call('GET', '/v1/approvals?limit=50&state=pending')).json as CursorPage<ApprovalRequest>;
  return page.data.filter((a) => a.tool === 'request_deploy');
}

async function cardFor(engine: Engine, version: string): Promise<ApprovalRequest> {
  for (let i = 0; i < 80; i += 1) {
    const card = (await pendingDeployCards(engine)).find((a) => a.title.includes(version));
    if (card !== undefined) return card;
    await sleep(100);
  }
  throw new Error(`no pending deploy card for ${version}`);
}

const answerCard = (engine: Engine, card: ApprovalRequest, actionId: 'approve' | 'reject') =>
  engine.call('POST', `/v1/approvals/${card.id}/decision`, { actionId, argsHash: card.argsHash }, { press: true });

async function setUp(engine: Engine, target: FakeTarget): Promise<void> {
  const put = await engine.call('PUT', '/v1/deploys/settings', {
    runner: { url: target.apiUrl, clientId: 'hub', secretFile: target.secretFile },
    targets: [{ id: 'app', name: 'The app' }],
  });
  expect(put.status, JSON.stringify(put.json)).toBe(200);
}

const jobsOf = async (target: FakeTarget): Promise<JobRecord[]> =>
  (await new RunnerClient({ baseUrl: target.apiUrl, clientId: 'hub', secret: target.hubSecret }).call(
    'GET',
    '/v1/jobs?limit=50',
  )) as JobRecord[];

/** The declined check: a card the person declines starts nothing. Answers its failures. */
async function declinedStartsNothing(engine: Engine, target: FakeTarget): Promise<string[]> {
  const failures: string[] = [];
  const answer = await request(engine, 'session-declined', 'app', 'v2');
  if (answer['status'] !== 'awaiting_approval') failures.push(`the request answered ${JSON.stringify(answer)}`);
  try {
    const card = await cardFor(engine, 'v2');
    const declined = await answerCard(engine, card, 'reject');
    if (declined.status !== 200) failures.push(`declining answered ${String(declined.status)}`);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  await sleep(1500);
  const jobs = await jobsOf(target);
  if (jobs.length > 0) failures.push(`the runner has ${String(jobs.length)} job(s) after a declined card`);
  if (target.serving() !== 'v1') failures.push(`the site serves ${String(target.serving())}`);
  engine.send({ op: 'end', sessionId: 'session-declined' });
  return failures;
}

describe('L.9: the deploy desk and an outside engine in the real local engine', () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(() => {
    for (const child of running) child.kill('SIGKILL');
    running.clear();
  });
  afterAll(async () => {
    for (const step of cleanup.reverse()) await step();
  }, 60_000);

  const fresh = async (): Promise<{ dir: string; target: FakeTarget }> => {
    const dir = await mkdtemp(join(tmpdir(), 'local-desk-'));
    const target = await startFakeTarget({
      projectId: randomUUID(),
      initial: 'v1',
      deliver: () => Promise.resolve(),
    });
    target.load('v2');
    cleanup.push(async () => {
      await target.close();
      await rm(dir, { recursive: true, force: true });
    });
    return { dir, target };
  };

  it('refuses an unknown target, starts nothing for a declined card, deploys an accepted one and posts its outcome; an engine run costs on the ledger', async () => {
    const { dir, target } = await fresh();
    const engine = await launch(CHILD, launcherEnv(dir));

    // Settings: the app's own, never answering the runner's secret.
    await setUp(engine, target);
    const settings = await engine.call('GET', '/v1/deploys/settings');
    expect(settings.json).toMatchObject({ targets: [{ id: 'app', name: 'The app' }], open: null });
    expect(JSON.stringify(settings.json)).not.toContain(target.hubSecret);
    expect((await engine.call('PUT', '/v1/deploys/settings', { targets: [{ id: 'app' }] })).status).toBe(400);

    // Unknown target: refused before any card; the runner is never asked.
    const unknown = await request(engine, 'session-unknown', 'elsewhere', 'v2');
    expect(unknown['status']).toBe('refused');
    expect(await pendingDeployCards(engine)).toEqual([]);
    engine.send({ op: 'end', sessionId: 'session-unknown' });

    // Declined: nothing starts.
    expect(await declinedStartsNothing(engine, target)).toEqual([]);

    // Accepted: the runner deploys it, and the session hears both the hand-over and the outcome.
    const asked = await request(engine, 'session-accepted', 'app', 'v2');
    expect(asked['status']).toBe('awaiting_approval');
    const card = await cardFor(engine, 'v2');
    expect(card.status).toBe('pending');
    expect((await answerCard(engine, card, 'approve')).status).toBe(200);
    const handed = await engine.line((l) => (l['notice'] as Line | undefined)?.['sessionId'] === 'session-accepted');
    expect(String((handed['notice'] as Line)['text'])).toMatch(
      /^Deploy job [0-9a-f-]{36} \(v2 to app\) is on the deploy runner/,
    );
    const live = await engine.line((l) => {
      const text = (l['notice'] as Line | undefined)?.['text'];
      return typeof text === 'string' && text.includes('passed its health gate and is live');
    }, 30_000);
    expect((live['notice'] as Line)['sessionId']).toBe('session-accepted');
    expect(target.serving()).toBe('v2');
    const jobs = await jobsOf(target);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.request.acceptance.approvalId).toMatch(/^deploy-/);
    // The card was executed once, by the desk.
    const executed = (await engine.call('GET', `/v1/approvals/${card.id}`)).json as ApprovalRequest;
    expect(executed.status).toBe('done');
    engine.send({ op: 'end', sessionId: 'session-accepted' });

    // Incidents read the same runner from the app settings; a healthy deploy opened none.
    const incidents = await engine.call('GET', '/v1/code/incidents');
    expect(incidents.status, JSON.stringify(incidents.json)).toBe(200);
    expect(incidents.json).toEqual({ incidents: [], runnerConfigured: true });

    // An outside engine: a Claude Code run on the project's subscription writes its reported cost.
    const project = (await engine.call('POST', '/v1/code/projects', { name: 'site', source: { kind: 'empty' } }))
      .json as { id: string };
    const account = (
      await engine.call('POST', '/v1/ai-accounts', {
        label: 'acct-X',
        kind: 'claude-subscription',
        vendor: 'anthropic',
        scope: 'person',
      })
    ).json as AiAccount;
    expect(account.id, JSON.stringify(account)).toBeTruthy();
    const assigned = await engine.call('PUT', `/v1/ai-claude-accounts/${project.id}`, { accountId: account.id });
    expect(assigned.status, JSON.stringify(assigned.json)).toBe(200);
    const folders = await ensureAccountFolders(resolve(dir, 'engine-accounts'), LOCAL_ORG_ID, account.id);
    await standInSignIn(
      folders.config,
      account.label,
      ['sk', 'ant', 'oat01', randomBytes(24).toString('hex')].join('-'),
    );
    const binary = await standInBinary(dir, 'claude');
    const runId = randomUUID();
    engine.send({ op: 'engine', id: runId, projectId: project.id, binary });
    const ran = await engine.line((l) => l['id'] === runId, 60_000);
    expect(ran['error']).toBeUndefined();
    const rows = ran['rows'] as Line[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reported_by: 'claude-code',
      billed: false,
      account_id: account.id,
      feature: 'engine.claude-code',
      input_tokens: 100,
    });
    expect(Number(rows[0]?.['cost_usd'])).toBe(0.25);
    const ledger = (await engine.call('GET', `/v1/ai-ledger?projectId=${project.id}&limit=50`)).json as LedgerPage;
    expect(JSON.stringify(ledger)).toContain('engine.claude-code');

    await engine.stop();
  }, 240_000);

  it('(mutant) a desk whose card is bypassed is caught: a declined card reaches the runner', async () => {
    const { dir, target } = await fresh();
    const engine = await launch(CHILD, launcherEnv(dir), ['--mutant=cardBypassed']);
    await setUp(engine, target);
    const failures = await declinedStartsNothing(engine, target);
    await engine.stop();
    // Caught for the reason that matters: the runner got a job nobody accepted.
    expect(failures.some((failure) => /the runner has \d+ job\(s\) after a declined card/.test(failure))).toBe(true);
  }, 120_000);
});
