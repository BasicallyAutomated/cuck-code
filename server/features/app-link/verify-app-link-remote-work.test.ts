/**
 * verify-app-link-remote §19 (P.6, P.7, the app's half of "Send to my app": handed-off work reported back; kept in its
 * own file because it restarts the app). The real local engine as server/main.ts starts it (`startServer(config,
 * LOCAL_MODULES)`: MODE=local on SQLite, loopback, a launch token; the sessions' model a scripted one through
 * `setSessionHosting`) linked to the stand-in hub (./testing/stand-in-hub.ts), whose `POST /app/work/done` reads every
 * report with the SDK's own `parseAppLinkWorkDone` and keeps one per work id with `AppLinkWorkDoneLedger`, the rule
 * the plugin keeps:
 *
 *   §19a a handed-off task runs in its session, the verifier (a separate read-only checker session) passes it, and
 *        `work/done` is sent ONCE, signed, acknowledged `{workId, moved}`; the Hub connection line counts it reported
 *   §19b a verifier that keeps failing sends the work back to the agent until the attempts are spent, then reports
 *        `failed` with those attempts
 *   §19c a verifier that fails once and then passes reports `done` after 2 attempts
 *   §19d the hub's acknowledgement is lost; the app is restarted before it tries again; the resend after the restart
 *        carries the same body and is deduplicated at the hub (acted on once); nothing runs again
 *
 * Mutant: the outcome reported before the verifier has run (`workSeams.verifyFirst` false) is caught by §19b's check
 * (a failing task reported `done`, no checker session at report time).
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_LINK_PATHS,
  AppLinkWorkDoneLedger,
  parseAppLinkWorkDone,
  type AppLinkHubRequest,
  type AppLinkJson,
  type AppLinkWorkDone,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { loadConfig, type ServerConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { resetWorkSeams, workSeams } from './work.ts';
import { workOf } from './work-store.ts';

const TOKEN = randomBytes(24).toString('hex');

/**
 * The last user message's words, without the peers brief a session's first turn carries (it quotes the other sessions'
 * titles, `[pass]` and `[fail]` among them: they are not this turn's task).
 */
const textOf = (request: Parameters<ModelPort['stream']>[0]): string => {
  const last = request.messages.filter((message) => message.role === 'user').at(-1);
  return (last?.content ?? [])
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join(' ')
    .replace(/You are not the only session in this project\.[\s\S]*?anyone’s approval\./, '');
};

/**
 * The scripted model. A checker turn (its prompt asks for a VERDICT line) passes exactly when the agent's report it was
 * given says DONE-OK. An agent turn says DONE-OK for a `[pass]` task, never for a `[fail]` one, and for a `[second]`
 * one only once the verifier has sent it back.
 */
function answerOf(prompt: string): string {
  if (prompt.includes('You are the verifier')) {
    return prompt.includes('DONE-OK')
      ? 'Read the change.\nVERDICT: PASS — the endpoint answers'
      : 'VERDICT: FAIL — the endpoint is missing';
  }
  if (prompt.includes('[pass]')) return 'Implemented it. DONE-OK';
  if (prompt.includes('does not agree yet')) return prompt.includes('[second]') ? 'Fixed it. DONE-OK' : 'Still trying.';
  if (prompt.includes('[second]') || prompt.includes('[fail]')) return 'I tried.';
  return 'Nothing to do.';
}

const model: ModelPort = {
  async *stream(request) {
    const answer = answerOf(textOf(request));
    for (const word of answer.split(/(?=\s)/)) {
      await new Promise((done) => setTimeout(done, 5));
      if (request.signal.aborted) break;
      yield { type: 'text.delta', text: word };
    }
    const done: ModelEvent = {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
    yield done;
  },
};

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

interface Receipt {
  readonly at: number;
  readonly installId: string;
  readonly report: AppLinkWorkDone;
  readonly duplicate: boolean;
  /** Checker sessions of the task's project at the moment the hub acted (0 on a duplicate). */
  readonly checkers: number;
}

describe('verify-app-link-remote §19 (P.6, P.7: handed-off work reported back)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;
  let config: ServerConfig;
  let alpha: CodeProject;
  const ledger = new AppLinkWorkDoneLedger();
  const receipts: Receipt[] = [];
  /** The next acknowledgement is lost: the hub acts, then cuts the connection. */
  let loseNextAck = false;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's shape
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }
  const status = async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json;
  const sessions = async () =>
    (await local<{ data: CodeSession[] }>('GET', `/v1/code/projects/${alpha.id}/sessions?limit=100`)).json.data;
  const checkerCount = async (title: string) =>
    (await sessions()).filter((session) => session.title === `Verify: ${title}`).length;
  const userTurns = async (sessionId: string) =>
    (
      await local<{ data: { role: string }[] }>('GET', `/v1/code/sessions/${sessionId}/messages?limit=100`)
    ).json.data.filter((message) => message.role === 'user').length;

  async function ask<T = AppLinkJson>(request: Record<string, unknown>): Promise<T> {
    const reply = await hub.ask(request as AppLinkHubRequest, 8_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}: ${reply.error.message}`);
    return reply.result as T;
  }

  const handOff = (workId: string, title: string, maxAttempts?: number) =>
    ask<{ sessionId: string; messageId: string; existing: boolean }>({
      op: 'tasks.handoff',
      projectId: alpha.id,
      task: {
        hubTaskId: `ah-task-${workId}`,
        workId,
        title,
        description: 'Add the /health endpoint.',
        acceptance: 'GET /health answers 200.',
        ...(maxAttempts === undefined ? {} : { maxAttempts }),
      },
      permissionMode: 'acceptEdits',
    });

  const receiptsOf = (workId: string) => receipts.filter((receipt) => receipt.report.workId === workId);
  const acted = (workId: string) => receiptsOf(workId).filter((receipt) => !receipt.duplicate);

  async function boot(): Promise<void> {
    server = await startServer(config, LOCAL_MODULES);
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(server.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
  }
  const connected = () =>
    until('connected', async () => (await status()).state === 'connected' && hub.openStreams === 1);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-work-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    workSeams.turnWait = () => ({ pollMs: () => 40, timeoutMs: 15_000 });
    workSeams.reportDelayMs = () => 200;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'files', 'rows', 'transfers', 'api', 'events'],
    });
    hub.extraRoutes = async ({ method, path, raw, installId, response }) => {
      if (method !== 'POST' || path !== APP_LINK_PATHS.workDone) return false;
      let report: AppLinkWorkDone;
      try {
        report = parseAppLinkWorkDone(JSON.parse(raw.toString('utf8')));
      } catch (error) {
        response
          .writeHead(400, { 'content-type': 'application/json' })
          .end(JSON.stringify({ error: { code: 'invalid-report', message: String(error) } }));
        return true;
      }
      let checkers = 0;
      const { answer, duplicate } = await ledger.receive(installId, report, async (first) => {
        const session = (await sessions()).find((s) => s.id === first.sessionId);
        checkers = await checkerCount(session?.title ?? '');
        return { workId: first.workId, moved: true };
      });
      receipts.push({ at: Date.now(), installId, report, duplicate, checkers });
      if (loseNextAck) {
        loseNextAck = false;
        response.socket?.destroy();
        return true;
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      return true;
    };
    await hub.start();
    config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LLM_FAKE_DELAY_MS: '5',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    await boot();
    alpha = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } })).json;
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await connected();
  }, 60_000);

  afterAll(async () => {
    resetAppLinkSeams();
    resetWorkSeams();
    setSessionHosting(server.built.services, null);
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });

  /** §19a: runs, checked, reported once. */
  async function checkPassing(workId: string): Promise<void> {
    const title = `Health endpoint ${workId} [pass]`;
    const handed = await handOff(workId, title);
    await until(`${workId} reported`, () => acted(workId).length === 1);
    const [receipt] = acted(workId);
    expect(receipt?.report).toMatchObject({
      workId,
      hubTaskId: `ah-task-${workId}`,
      outcome: 'done',
      attempts: 1,
      sessionId: handed.sessionId,
    });
    expect(receipt?.report.summary).toMatch(/DONE-OK[\s\S]*Verifier: PASS/);
    // The verifier ran (its own session) before the hub heard anything.
    expect(receipt?.checkers).toBe(1);
    await until(
      `${workId} acknowledged`,
      async () => (await workOf(server.built.services.db, workId))?.state === 'reported',
    );
    expect(await workOf(server.built.services.db, workId)).toMatchObject({ moved: true, outcome: 'done' });
    // Sent once: nothing more comes for it.
    await new Promise((done) => setTimeout(done, 600));
    expect(receiptsOf(workId)).toHaveLength(1);
    // Handing it off again answers the same session and starts no second piece of work.
    expect((await handOff(workId, title)).existing).toBe(true);
    await new Promise((done) => setTimeout(done, 300));
    expect(receiptsOf(workId)).toHaveLength(1);
  }

  /** §19b: a verifier that keeps failing → `failed` after the attempts. */
  async function checkFailing(workId: string): Promise<void> {
    const title = `Health endpoint ${workId} [fail]`;
    const handed = await handOff(workId, title, 2);
    await until(`${workId} reported`, () => acted(workId).length === 1);
    const [receipt] = acted(workId);
    expect(receipt?.report).toMatchObject({ workId, outcome: 'failed', attempts: 2, sessionId: handed.sessionId });
    expect(receipt?.report.summary).toMatch(/Verifier: FAIL — the endpoint is missing \(after 2 attempts\)/);
    expect(receipt?.checkers).toBe(2);
    // The agent was sent back once (the hand-off's turn plus one retry).
    expect(await userTurns(handed.sessionId)).toBe(2);
  }

  it('§19a a handed-off task runs, the verifier passes it, work/done is sent once and acknowledged', async () => {
    await checkPassing('w-pass');
    const line = (await status()).handedOffWork;
    expect(line.reported).toBeGreaterThanOrEqual(1);
    expect(line.running + line.reporting).toBe(0);
  }, 60_000);

  it('§19b a failing verifier reports failed after the attempts', async () => {
    await checkFailing('w-fail');
  }, 60_000);

  it('§19c a verifier that fails once, then passes, reports done after 2 attempts', async () => {
    const handed = await handOff('w-second', 'Health endpoint w-second [second]');
    await until('w-second reported', () => acted('w-second').length === 1);
    expect(acted('w-second')[0]?.report).toMatchObject({ outcome: 'done', attempts: 2, sessionId: handed.sessionId });
    expect(acted('w-second')[0]?.checkers).toBe(2);
  }, 60_000);

  it('§19d a resend after a restart is deduplicated, and nothing runs again', async () => {
    workSeams.reportDelayMs = () => 2_500;
    loseNextAck = true;
    const title = 'Health endpoint w-restart [pass]';
    const handed = await handOff('w-restart', title);
    await until('w-restart acted', () => acted('w-restart').length === 1);
    await until('the lost answer noticed', async () => {
      const work = await workOf(server.built.services.db, 'w-restart');
      return work?.state === 'reporting' && work.reportTries === 1;
    });
    const before = await workOf(server.built.services.db, 'w-restart');
    // A relaunch before the resend.
    const restartedAt = Date.now();
    setSessionHosting(server.built.services, null);
    await server.stop();
    workSeams.reportDelayMs = () => 200;
    await boot();
    await connected();
    await until('w-restart resent', () => receiptsOf('w-restart').length === 2);
    const [first, resent] = receiptsOf('w-restart');
    expect(resent?.at).toBeGreaterThan(restartedAt);
    expect(resent?.duplicate).toBe(true);
    expect(acted('w-restart')).toHaveLength(1);
    // The same body: the report was fixed when it was decided.
    expect(resent?.report).toEqual(first?.report);
    expect(resent?.report.seq).toBe(before?.seq);
    await until(
      'w-restart acknowledged',
      async () => (await workOf(server.built.services.db, 'w-restart'))?.state === 'reported',
    );
    // Nothing ran again: one agent turn, one checker.
    expect(await userTurns(handed.sessionId)).toBe(1);
    expect(await checkerCount(title)).toBe(1);
    // Every report seq is the install's own, in decision order, none twice.
    const seqs = receipts.filter((r) => !r.duplicate).map((r) => r.report.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  }, 90_000);

  it('mutant: the outcome sent before the verifier ran is caught', async () => {
    workSeams.verifyFirst = () => false;
    try {
      await expect(checkFailing('w-mutant')).rejects.toThrow();
      expect(acted('w-mutant')[0]?.report.outcome).toBe('done');
      expect(acted('w-mutant')[0]?.checkers).toBe(0);
    } finally {
      workSeams.verifyFirst = () => true;
    }
  }, 60_000);
});
