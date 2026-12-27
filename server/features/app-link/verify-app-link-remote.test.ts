/**
 * verify-app-link-remote (P.3 and P.4, the app's half; hub API 2.1). The real local engine as server/main.ts starts it
 * (`startServer(config, LOCAL_MODULES)`: MODE=local on SQLite, listening on loopback with a launch token; the
 * sessions' model is a scripted one through the sessions' own hosting seam, `setSessionHosting`, since no AI account
 * pays here) linked to a stand-in hub that speaks 2.1 (./testing/stand-in-hub.ts):
 *
 *   §1  the hub lists projects and machines, and reaches the whole Code API (`api.call`) as the local person
 *   §2  it starts a session, steers it, and receives the turn's events in order (ids `<turn>:0…N`, seq 1…)
 *   §3  the stream drops mid-turn; the hub resubscribes after the last id it holds and misses nothing, twice nothing
 *   §4  it stops a running turn (`message.stopped` arrives)
 *   §5  it hands off a task (once per hub task) and links a project to a hub job
 *   §6  a hidden project answers `not_found` everywhere (and the link itself is out of reach)
 *   §7  secret values never go up (a value written into a file comes back as its marker)
 *   §8  realtime events of a project come up (a file change)
 *   §10 P.5: the hub unlinks a project from its job (`projects.unlinkJob`; a stale unlink naming another job is a no-op)
 *   §11 P.18: a hub-started session runs at the mode the hub asked (`auto`, `bypass`), and its turn runs; the person's
 *       own call on this machine is still held to their ceiling
 *   §12 P.5's picker: the app's own routes list the hub's jobs, link a project (the hub's record and this app's
 *       agree), read it back and unlink it, every call signed with the link's key; an archived job and a hidden project
 *       are refused
 *   §13 P.4: a file written through the link (AGENTS.md, as the hub's set_up_cuck_project does) answers within its
 *       timeout and is on disk
 *   §14 P.4: the hub's requests are answered concurrently: a quick list asked after a slow call answers first
 *   §15 P.4: a turn the person starts on this computer reaches the hub's session subscription
 *   §16 P.4: `sessions.stop` without a messageId stops the turn running now, a locally started one included
 *   §17 P.5: "Send to the job's files": a file of a linked project goes up as a transfer (`purpose: 'file'`) and is named
 *       to the hub's `/app/jobs/files`, byte for byte; the hub's refusal (no `files.upload` on the job) comes back as
 *       `sent: false` with its code and nothing placed; a path outside the project, an environment file and a hidden
 *       project are refused here; a project with no job link opens no transfer at all; `transfer-in-flight` is shown
 *       as the hub's refusal; after `files-not-permitted` the person may ask the job's file manager: with `offer` the hub
 *       files a request (`offered`, its `offerId`) with the same bytes and still places nothing
 *   §18 P.5: the hub unlinking a job (`projects.unlinkJob`) resends the project set at once (the job gone from it); a
 *       stale unlink changes nothing and resends nothing
 *   §9  an unknown op is `unsupported`; a 1.x hub is refused
 *
 * Negative control: the remote switched off (every 2.1 op answers `unsupported`, and §2 fails). Mutants, each caught by
 * its check: a hidden project served, a secret value sent up, events resumed from 0, a hub-started session held to the
 * machine's own ceiling (`auto` refused or lowered to Auto-edit), the hub's requests answered one at a time (serial
 * dispatch: §14's list waits behind the slow call).
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_LINK_REMOTE_OPS,
  type AppLinkEvent,
  type AppLinkHubRequest,
  type AppLinkJson,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { linkedJobOf } from './ops/store.ts';
import { loadLink } from './repo.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { TransfersHub } from './testing/transfers-hub.ts';

const TOKEN = randomBytes(24).toString('hex');
const SECRET = `sk-live-${randomBytes(12).toString('hex')}`;
/** A prompt the fake model echoes word by word (LLM_FAKE_DELAY_MS apart): a turn of about two seconds. */
const LONG = Array.from({ length: 40 }, (_, n) => `word${String(n)}`).join(' ');

/**
 * The model: the person's last message back, word by word, 40 ms apart (a long prompt makes a turn of seconds). Only
 * the message's LAST text part, the person's own words: the starting context's environment facts ride ahead of them in
 * the first turn's message, and echoing those too (a hundred-odd words) outran every wait here (2026-11-27).
 */
const model: ModelPort = {
  async *stream(request) {
    const last = request.messages.filter((message) => message.role === 'user').at(-1);
    const text = (last?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).at(-1) ?? '';
    for (const word of `Echo: ${text}`.split(/(?=\s)/)) {
      await new Promise((done) => setTimeout(done, 40));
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

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

const typeOf = (event: AppLinkEvent): unknown => (event.event as { type?: unknown } | null)?.type;

describe('verify-app-link-remote (P.3, P.4: hub API 2.1)', () => {
  let dir: string;
  let hub: StandInHub;
  let tx: TransfersHub;
  let server: RunningServer;
  let alpha: CodeProject;
  let hidden: CodeProject;
  let hiddenSession: CodeSession;

  /** The person's own call on this machine (the launch token). */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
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

  /** The hub asks; the reply's result, or a thrown error naming its code. */
  async function ask<T = AppLinkJson>(request: AppLinkHubRequest | Record<string, unknown>): Promise<T> {
    const reply = await hub.ask(request as AppLinkHubRequest, 8_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}: ${reply.error.message}`);
    return reply.result as T;
  }
  async function refusal(request: AppLinkHubRequest | Record<string, unknown>): Promise<string> {
    const reply: AppLinkUpItem = await hub.ask(request as AppLinkHubRequest, 8_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    if (reply.ok) throw new Error(`answered: ${JSON.stringify(reply.result).slice(0, 200)}`);
    return reply.error.code;
  }

  const eventsOf = (subscriptionId: string) => hub.events.get(subscriptionId) ?? [];
  const turnEnded = (subscriptionId: string, turnId: string, type = 'message.completed') =>
    eventsOf(subscriptionId).some((event) => event.id.startsWith(`${turnId}:`) && typeOf(event) === type);

  /** The turn's events as the hub holds them: ids `<turn>:0…N` in order, none twice, ending with `endType`. */
  function expectWholeTurn(subscriptionId: string, turnId: string, endType = 'message.completed'): AppLinkEvent[] {
    const turn = eventsOf(subscriptionId).filter((event) => event.id.startsWith(`${turnId}:`));
    expect(turn.map((event) => event.id)).toEqual(turn.map((_, n) => `${turnId}:${String(n)}`));
    expect(typeOf(turn[0] as AppLinkEvent)).toBe('message.created');
    expect(typeOf(turn.at(-1) as AppLinkEvent)).toBe(endType);
    const received = (hub.receivedEventIds.get(subscriptionId) ?? []).filter((id) => id.startsWith(`${turnId}:`));
    expect(new Set(received).size).toBe(received.length);
    const seqs = eventsOf(subscriptionId).map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_, n) => n + 1));
    return turn;
  }

  const connected = () =>
    until('connected', async () => (await status()).state === 'connected' && hub.openStreams === 1);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-remote-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'files', 'rows', 'transfers', 'api', 'events'],
    });
    await hub.start();
    tx = new TransfersHub(hub, join(dir, 'hub'));
    const file = join(dir, 'local.db');
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LLM_FAKE_DELAY_MS: '40',
      // Nothing of this proof listens beyond loopback (the LAN page and the worker gateway stay on 127.0.0.1).
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      // No command runs here; the turns only talk (bubblewrap is the machine's, not this proof's).
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(server.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    alpha = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } })).json;
    hidden = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Hidden', source: { kind: 'empty' } }))
      .json;
    hiddenSession = (
      await local<CodeSession>('POST', `/v1/code/projects/${hidden.id}/sessions`, { toolHost: 'server' })
    ).json;
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await connected();
    expect((await status()).capabilities).toEqual(expect.arrayContaining(['api', 'events', 'sessions', 'machines']));
  }, 60_000);

  afterAll(async () => {
    resetAppLinkSeams();
    setSessionHosting(server.built.services, null);
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    const delay = appLinkSeams.reconnectDelayMs;
    resetAppLinkSeams();
    appLinkSeams.reconnectDelayMs = delay;
  });

  // ── the checks (each also run under its mutant below) ──

  async function checkSessionFlow(subscriptionId: string): Promise<string> {
    const started = await ask<{ sessionId: string; messageId: string | null }>({
      op: 'sessions.start',
      projectId: alpha.id,
      title: 'From the hub',
      permissionMode: 'acceptEdits',
    });
    expect(started.messageId).toBeNull();
    await ask({ op: 'events.subscribe', subscriptionId, topic: { kind: 'session', sessionId: started.sessionId } });
    const steered = await ask<{ messageId: string }>({
      op: 'sessions.steer',
      sessionId: started.sessionId,
      content: 'say hello to the hub',
    });
    await until('the turn ended at the hub', () => turnEnded(subscriptionId, steered.messageId));
    const turn = expectWholeTurn(subscriptionId, steered.messageId);
    expect(turn.length).toBeGreaterThan(3);
    const text = turn
      .filter((event) => typeOf(event) === 'message.delta')
      .map((event) => (event.event as { delta: string }).delta)
      .join('');
    expect(text).toContain('hello');
    if (process.env['T1_DEBUG'] === '1') console.log('turn', turn.length, JSON.stringify(text).slice(0, 400));
    return started.sessionId;
  }

  async function checkResume(sessionId: string, subscriptionId: string): Promise<void> {
    await ask({ op: 'events.subscribe', subscriptionId, topic: { kind: 'session', sessionId } });
    const opened = hub.streamsOpened.length;
    const { messageId } = await ask<{ messageId: string }>({ op: 'sessions.steer', sessionId, content: LONG });
    await until('some of the turn arrived', () => eventsOf(subscriptionId).length >= 6);
    hub.dropStreams();
    await until('the stream came back', () => hub.streamsOpened.length > opened && hub.openStreams === 1);
    await connected();
    const held = hub.eventLog.lastId(subscriptionId);
    expect(held).not.toBeNull();
    expect(turnEnded(subscriptionId, messageId)).toBe(false); // the drop really cut the turn short at the hub
    const resumed = await ask<{ resumedAfter: string | null; gap: boolean }>({
      op: 'events.subscribe',
      subscriptionId,
      topic: { kind: 'session', sessionId },
      after: held,
      afterSeq: hub.eventLog.lastSeq(subscriptionId),
    });
    expect(resumed).toMatchObject({ resumedAfter: held, gap: false });
    await until('the turn ended at the hub after the resume', () => turnEnded(subscriptionId, messageId));
    const turn = expectWholeTurn(subscriptionId, messageId);
    expect(hub.eventDuplicates).toEqual([]);
    expect(hub.eventGaps).toEqual([]);
    const text = turn
      .filter((event) => typeOf(event) === 'message.delta')
      .map((event) => (event.event as { delta: string }).delta)
      .join('');
    expect(text).toContain('word0');
    expect(text).toContain('word39');
  }

  async function checkHidden(): Promise<void> {
    const res = await local('PATCH', `/v1/app-link/projects/${hidden.id}`, { visible: false });
    expect(res.status).toBe(200);
    expect(await refusal({ op: 'api.call', method: 'GET', path: `/v1/code/projects/${hidden.id}` })).toBe('not_found');
    expect(await refusal({ op: 'api.call', method: 'GET', path: `/v1/code/sessions/${hiddenSession.id}` })).toBe(
      'not_found',
    );
    const listed = await ask<{ status: number; body: { data: { id: string }[] } }>({
      op: 'api.call',
      method: 'GET',
      path: '/v1/code/projects',
      query: { limit: '100' },
    });
    expect(listed.status).toBe(200);
    expect(listed.body.data.map((project) => project.id)).toContain(alpha.id);
    expect(listed.body.data.map((project) => project.id)).not.toContain(hidden.id);
    expect(await refusal({ op: 'sessions.start', projectId: hidden.id })).toBe('not_found');
    expect(await refusal({ op: 'testRuns.get', projectId: hidden.id, runId: randomUUID() })).toBe('not_found');
    expect(
      await refusal({
        op: 'events.subscribe',
        subscriptionId: 'hidden',
        topic: { kind: 'session', sessionId: hiddenSession.id },
      }),
    ).toBe('not_found');
    expect(await refusal({ op: 'projects.linkJob', projectId: hidden.id, launchSiteJobId: 'j', businessId: 'b' })).toBe(
      'not_found',
    );
    expect(
      await refusal({ op: 'tasks.handoff', projectId: hidden.id, task: { hubTaskId: 'h-1', title: 'Nope' } }),
    ).toBe('not_found');
  }

  async function checkSecret(): Promise<void> {
    const put = await ask<{ status: number }>({
      op: 'api.call',
      method: 'PUT',
      path: `/v1/code/projects/${alpha.id}/secrets/API_TOKEN`,
      body: { value: SECRET },
    });
    expect(put.status).toBe(200);
    // A file holding the value, written on disk (so the hub never sends it: §13 writes through the link).
    const folder = (await folderOfProject(server.built.services, alpha.id)) ?? '';
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'notes.txt'), `the key is ${SECRET}\n`);
    const read = await ask<{ status: number; body: { content: string } }>({
      op: 'api.call',
      method: 'GET',
      path: `/v1/code/projects/${alpha.id}/file`,
      query: { path: 'notes.txt' },
    });
    expect(read.status).toBe(200);
    expect(read.body.content).toContain('the key is');
    expect(read.body.content).not.toContain(SECRET);
    expect(read.body.content).toContain('[secret:API_TOKEN]');
    expect(JSON.stringify(hub.batches)).not.toContain(SECRET);
  }

  // ── §1 ──
  it('§1 lists projects and machines, and calls the Code API as the local person', async () => {
    const projects = await ask<{ id: string; name: string }[]>({ op: 'projects.list' });
    expect(projects.map((project) => project.name)).toEqual(['Alpha', 'Hidden']);
    const machines = await ask<Record<string, unknown>>({ op: 'machines.list' });
    expect(typeof machines).toBe('object');
    const direct = await local<unknown>('GET', '/v1/machines');
    expect(Object.keys(machines).sort()).toEqual(Object.keys(direct.json as object).sort());
    const one = await ask<{ status: number; body: { id: string; name: string } }>({
      op: 'api.call',
      method: 'GET',
      path: `/v1/code/projects/${alpha.id}`,
    });
    expect(one).toMatchObject({ status: 200, body: { id: alpha.id, name: 'Alpha' } });
    // A Code API refusal comes back as the API answered it.
    const missing = await ask<{ status: number }>({
      op: 'api.call',
      method: 'GET',
      path: `/v1/code/projects/${randomUUID()}`,
    });
    expect(missing.status).toBe(404);
  });

  let sessionId = '';
  // ── §2 ──
  it('§2 starts a session, steers it, and receives its turn events in order', async () => {
    sessionId = await checkSessionFlow('s-flow');
  }, 30_000);

  // ── §3 ──
  it('§3 drops the stream mid-turn and resumes without loss', async () => {
    await checkResume(sessionId, 's-resume');
  }, 30_000);

  // ── §4 ──
  it('§4 stops a running turn', async () => {
    await ask({ op: 'events.subscribe', subscriptionId: 's-stop', topic: { kind: 'session', sessionId } });
    const { messageId } = await ask<{ messageId: string }>({ op: 'sessions.steer', sessionId, content: LONG });
    await until('the turn is running at the hub', () => eventsOf('s-stop').length >= 3);
    const stopped = await ask<{ messageId: string | null }>({ op: 'sessions.stop', sessionId });
    expect(stopped.messageId).toBe(messageId);
    await until('the turn ended as stopped', () => turnEnded('s-stop', messageId, 'message.stopped'));
    expectWholeTurn('s-stop', messageId, 'message.stopped');
  }, 30_000);

  // ── §5 ──
  it('§5 hands off a task once, and links a project to a hub job', async () => {
    const task = {
      hubTaskId: 'task-42',
      title: 'Fix the login page',
      description: 'The button does nothing.',
      url: 'https://hub.example/tasks/42',
    };
    const first = await ask<{ sessionId: string; messageId: string; existing: boolean }>({
      op: 'tasks.handoff',
      projectId: alpha.id,
      task,
    });
    expect(first.existing).toBe(false);
    const again = await ask<{ sessionId: string; existing: boolean }>({
      op: 'tasks.handoff',
      projectId: alpha.id,
      task,
    });
    expect(again).toMatchObject({ sessionId: first.sessionId, existing: true });
    const session = await local<CodeSession>('GET', `/v1/code/sessions/${first.sessionId}`);
    expect(session.json.title).toBe('Fix the login page');
    await until('the handed-off turn finished', async () => {
      const page = await local<{ data: { role: string; status: string }[] }>(
        'GET',
        `/v1/code/sessions/${first.sessionId}/messages?limit=50`,
      );
      return page.json.data.some((message) => message.role === 'assistant' && message.status === 'complete');
    });
    const page = await local<{ data: { role: string; content: unknown }[] }>(
      'GET',
      `/v1/code/sessions/${first.sessionId}/messages?limit=50`,
    );
    expect(JSON.stringify(page.json.data.filter((message) => message.role === 'user'))).toContain('Fix the login page');

    const job = await ask<{ launchSiteJobId: string }>({
      op: 'projects.linkJob',
      projectId: alpha.id,
      launchSiteJobId: 'ls-job-7',
      businessId: 'biz-1',
    });
    expect(job.launchSiteJobId).toBe('ls-job-7');
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toMatchObject({ businessId: 'biz-1' });
    const listed = await ask<{ id: string; job?: { launchSiteJobId: string } }[]>({ op: 'projects.list' });
    expect(listed.find((project) => project.id === alpha.id)?.job?.launchSiteJobId).toBe('ls-job-7');
  }, 30_000);

  // ── §6 ──
  it('§6 a hidden project answers not_found; the link itself is out of reach', async () => {
    await checkHidden();
    expect(
      await refusal({
        op: 'api.call',
        method: 'PATCH',
        path: `/v1/app-link/projects/${hidden.id}`,
        body: { visible: true },
      }),
    ).toBe('forbidden');
    expect(await refusal({ op: 'api.call', method: 'DELETE', path: '/v1/app-link' })).toBe('forbidden');
    expect((await status()).state).toBe('connected');
  });

  // ── §7 ──
  it('§7 secret values never go up', async () => {
    await checkSecret();
  });

  // ── §8 ──
  it('§8 a project’s realtime events come up', async () => {
    const sample = await ask<{ status: number; body: { id: string } }>({
      op: 'api.call',
      method: 'POST',
      path: '/v1/code/projects',
      body: { name: 'Sample', source: { kind: 'sample' } },
    });
    expect(sample.status).toBe(200);
    await ask({ op: 'events.subscribe', subscriptionId: 'rt', topic: { kind: 'realtime', projectId: sample.body.id } });
    const branch = await ask<{ status: number }>({
      op: 'api.call',
      method: 'POST',
      path: `/v1/code/projects/${sample.body.id}/git/branches`,
      body: { name: 'from-the-hub', switch: true },
    });
    expect(branch.status).toBe(200);
    await until('the file change came up', () =>
      eventsOf('rt').some(
        (event) => typeOf(event) === 'code.files.changed' && JSON.stringify(event.event).includes(sample.body.id),
      ),
    );
    expect(eventsOf('rt')[0]?.id).toMatch(/^rt:\d+$/);
    await ask({ op: 'events.unsubscribe', subscriptionId: 'rt' });
  });

  // ── the negative control and the mutants ──
  it('negative control: the remote switched off answers every 2.1 op unsupported', async () => {
    appLinkSeams.remoteOps = () => false;
    for (const op of APP_LINK_REMOTE_OPS) expect(await refusal({ op })).toBe('unsupported');
    await expect(checkSessionFlow('s-off')).rejects.toThrow(/unsupported/);
    // 2.0's own ops still answer.
    expect(await ask({ op: 'ping' })).toBe('pong');
  });

  it('mutant: a hidden project served is caught', async () => {
    appLinkSeams.guardRemoteHidden = () => false;
    await expect(checkHidden()).rejects.toThrow(/answered/);
  });

  it('mutant: a secret value in a reply sent up is caught', async () => {
    appLinkSeams.withholdSecrets = () => false;
    await expect(checkSecret()).rejects.toThrow(/not to contain/);
  });

  it('mutant: events resumed from 0 is caught', async () => {
    appLinkSeams.resumeAfter = () => false;
    await expect(checkResume(sessionId, 's-resume-mutant')).rejects.toThrow();
    // What the mutant left: the same events twice at the hub.
    expect(hub.eventDuplicates.length).toBeGreaterThan(0);
  }, 30_000);

  // ── §10 ──
  it('§10 the hub unlinks a project from its job; a stale unlink is a no-op', async () => {
    await ask({ op: 'projects.linkJob', projectId: alpha.id, launchSiteJobId: 'ls-job-8', businessId: 'biz-1' });
    const stale = await ask<{ unlinked: unknown }>({
      op: 'projects.unlinkJob',
      projectId: alpha.id,
      launchSiteJobId: 'ls-job-other',
    });
    expect(stale.unlinked).toBeNull();
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toMatchObject({ launchSiteJobId: 'ls-job-8' });
    const done = await ask<{ projectId: string; unlinked: { launchSiteJobId: string } | null }>({
      op: 'projects.unlinkJob',
      projectId: alpha.id,
      launchSiteJobId: 'ls-job-8',
    });
    expect(done).toMatchObject({ projectId: alpha.id, unlinked: { launchSiteJobId: 'ls-job-8', businessId: 'biz-1' } });
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toBeNull();
    const listed = await ask<{ id: string; job?: unknown }[]>({ op: 'projects.list' });
    expect(listed.find((project) => project.id === alpha.id)?.job).toBeUndefined();
    expect(await refusal({ op: 'projects.unlinkJob', projectId: hidden.id })).toBe('not_found');
  });

  // ── §11 ──
  /** P.18: a session the hub starts in `mode` runs at that mode, and its turn runs. */
  async function checkHubMode(mode: 'auto' | 'bypass'): Promise<void> {
    const started = await ask<{ sessionId: string }>({
      op: 'sessions.start',
      projectId: alpha.id,
      title: `From the hub (${mode})`,
      permissionMode: mode,
    });
    const session = await local<CodeSession>('GET', `/v1/code/sessions/${started.sessionId}`);
    expect(session.json.permissionMode).toBe(mode);
    await ask({
      op: 'events.subscribe',
      subscriptionId: `s-mode-${mode}`,
      topic: { kind: 'session', sessionId: started.sessionId },
    });
    const steered = await ask<{ messageId: string }>({
      op: 'sessions.steer',
      sessionId: started.sessionId,
      content: 'work at the hub’s mode',
    });
    await until('the hub-mode turn ended', () => turnEnded(`s-mode-${mode}`, steered.messageId));
    expect((await local<CodeSession>('GET', `/v1/code/sessions/${started.sessionId}`)).json.permissionMode).toBe(mode);
  }

  it('§11 a hub-started session runs at the mode the hub asked; the person’s own call keeps their ceiling', async () => {
    await checkHubMode('auto');
    await checkHubMode('bypass');
    // The person's own Code tab on this machine: still held to their ceiling (Auto, LOCAL_SERVER_CONTEXT; never Bypass).
    const own = await local<{ error: { code: string } }>('POST', `/v1/code/projects/${alpha.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'bypass',
    });
    expect(own.status).toBe(403);
  }, 30_000);

  it('mutant: a hub-started session held to the machine’s own ceiling is caught', async () => {
    appLinkSeams.hubModes = () => false;
    // Bypass: the one mode above the person's own ceiling (they hold Auto themselves), so only the hub's grant carries it.
    await expect(checkHubMode('bypass')).rejects.toThrow();
  }, 30_000);

  // ── §12 ──
  it('§12 the picker: lists the hub’s jobs, links a project, reads it back and unlinks it, signed', async () => {
    const job = (id: string, archived = false) => ({
      id,
      businessId: 'biz-2',
      businessName: 'Harbor Works',
      title: `Job ${id}`,
      code: `SW-${id}`,
      phase: 'Build',
      status: 'ACTIVE',
      archived,
      projectManager: null,
    });
    hub.jobs = [job('11'), job('12'), job('13', true)];
    const installId = (await loadLink(server.built.services.db))?.install_id;
    const listed = await local<{ jobs: { id: string }[] }>('GET', '/v1/app-link/jobs?search=sw-12');
    expect(listed.status).toBe(200);
    expect(listed.json.jobs.map((entry) => entry.id)).toEqual(['12']);
    const linked = await local<{ linked: { launchSiteJobId: string } | null; hub: { linked: boolean } }>(
      'PUT',
      `/v1/app-link/projects/${alpha.id}/job`,
      { launchSiteJobId: '12', businessId: 'biz-2' },
    );
    expect(linked.status, JSON.stringify(linked.json)).toBe(200);
    expect(linked.json).toMatchObject({
      linked: { launchSiteJobId: '12', businessId: 'biz-2' },
      hub: { linked: true },
    });
    expect(hub.jobLinks.get(alpha.id)).toEqual({ launchSiteJobId: '12', businessId: 'biz-2' });
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toMatchObject({ launchSiteJobId: '12' });
    const read = await local<{ hub: { linked: boolean; job?: { code: string } } }>(
      'GET',
      `/v1/app-link/projects/${alpha.id}/job`,
    );
    expect(read.json.hub).toMatchObject({ linked: true, job: { code: 'SW-12' } });
    // The hub's gates decide: an archived job is refused, and this app keeps the link it had.
    const archived = await local<{ error: { code: string; message: string } }>(
      'PUT',
      `/v1/app-link/projects/${alpha.id}/job`,
      { launchSiteJobId: '13', businessId: 'biz-2' },
    );
    expect(archived.status).toBe(409);
    expect(archived.json.error.message).toMatch(/job-archived/);
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toMatchObject({ launchSiteJobId: '12' });
    // A hidden project is never linked from here.
    const hiddenLink = await local<{ error: { code: string } }>('PUT', `/v1/app-link/projects/${hidden.id}/job`, {
      launchSiteJobId: '11',
      businessId: 'biz-2',
    });
    expect(hiddenLink.status).toBe(409);
    const unlinked = await local<{ linked: unknown }>('DELETE', `/v1/app-link/projects/${alpha.id}/job`);
    expect(unlinked.status).toBe(200);
    expect(unlinked.json.linked).toBeNull();
    expect(hub.jobLinks.has(alpha.id)).toBe(false);
    expect(await linkedJobOf(server.built.services.db, alpha.id)).toBeNull();
    // Every call the picker made was signed with this app's key (the stand-in verifies; unsigned calls are refused).
    expect(hub.jobCalls.length).toBeGreaterThanOrEqual(5);
    expect(new Set(hub.jobCalls.map((entry) => entry.installId))).toEqual(new Set([installId]));
    const unsigned = await fetch(`${hub.url}/app/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(unsigned.status).toBe(401);
  }, 30_000);

  // ── §13 ──
  it('§13 a file written through the link answers within its timeout and lands on disk (AGENTS.md)', async () => {
    const content = `# Instructions from the hub\n\nRun the tests before you say done. ${randomUUID()}\n`;
    const started = Date.now();
    const written = await ask<{ status: number; body: { path: string; created: boolean; etag: string } }>({
      op: 'api.call',
      method: 'PUT',
      path: `/v1/code/projects/${alpha.id}/file`,
      body: { path: 'AGENTS.md', content, baseEtag: null },
    });
    expect(written.status, JSON.stringify(written.body)).toBe(200);
    expect(written.body).toMatchObject({ path: 'AGENTS.md', created: true });
    expect(Date.now() - started).toBeLessThan(8_000);
    const folder = (await folderOfProject(server.built.services, alpha.id)) ?? '';
    expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toBe(content);
    // The link is not stalled behind it: the next call answers too.
    expect(await ask({ op: 'ping' })).toBe('pong');
  }, 30_000);

  // ── §14 ──
  /** A slow call and a quick list in flight together: the order the replies came back in. */
  async function checkConcurrent(): Promise<string[]> {
    const slowPath = `/v1/code/projects/${alpha.id}`;
    appLinkSeams.beforeAnswer = async (request) => {
      const record = request as { op?: unknown; path?: unknown };
      if (record.op === 'api.call' && record.path === slowPath) await new Promise((done) => setTimeout(done, 1_500));
    };
    const order: string[] = [];
    const slow = ask<{ status: number }>({ op: 'api.call', method: 'GET', path: slowPath }).then((answer) => {
      order.push('slow');
      return answer;
    });
    await new Promise((done) => setTimeout(done, 100));
    const list = ask<{ id: string }[]>({ op: 'projects.list' }).then((answer) => {
      order.push('list');
      return answer;
    });
    const [slowAnswer, listAnswer] = await Promise.all([slow, list]);
    expect(slowAnswer.status).toBe(200);
    expect(listAnswer.map((project) => project.id)).toContain(alpha.id);
    expect(order).toEqual(['list', 'slow']);
    return order;
  }

  it('§14 the hub’s requests are answered concurrently: a quick list overtakes a slow call', async () => {
    await checkConcurrent();
  }, 30_000);

  it('mutant: serial dispatch restored is caught', async () => {
    appLinkSeams.serialDispatch = () => true;
    await expect(checkConcurrent()).rejects.toThrow();
  }, 30_000);

  // ── §15 ──
  /** The person starts a turn on this computer (the Code tab's own call); the request's body is read meanwhile. */
  async function localTurn(onSession: string, content: string): Promise<string> {
    const replyId = randomUUID();
    const res = await fetch(`${server.url}/v1/code/sessions/${onSession}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: randomUUID(), assistantClientMessageId: replyId, content }),
    });
    expect(res.status).toBe(200);
    void res.text().catch(() => undefined);
    return replyId;
  }

  let ownSession = '';
  it('§15 a turn the person starts on this computer reaches the hub’s subscription', async () => {
    ownSession = (await local<CodeSession>('POST', `/v1/code/projects/${alpha.id}/sessions`, { toolHost: 'server' }))
      .json.id;
    await ask({ op: 'events.subscribe', subscriptionId: 's-local', topic: { kind: 'session', sessionId: ownSession } });
    const replyId = await localTurn(ownSession, 'hello from this computer');
    await until('the local turn reached the hub', () => turnEnded('s-local', replyId), 15_000);
    const turn = expectWholeTurn('s-local', replyId);
    const text = turn
      .filter((event) => typeOf(event) === 'message.delta')
      .map((event) => (event.event as { delta: string }).delta)
      .join('');
    expect(text).toContain('this computer');
    // The listed reply carries the id it was opened under.
    const page = await local<{ data: { role: string; replyId?: string }[] }>(
      'GET',
      `/v1/code/sessions/${ownSession}/messages?limit=50`,
    );
    expect(page.json.data.filter((message) => message.role === 'assistant').map((m) => m.replyId)).toContain(replyId);
  }, 30_000);

  // ── §16 ──
  it('§16 a stop without a messageId stops the turn running now, a locally started one included', async () => {
    const replyId = await localTurn(ownSession, LONG);
    await until('the local turn is running at the hub', () =>
      eventsOf('s-local').some((event) => event.id.startsWith(`${replyId}:`) && typeOf(event) === 'message.delta'),
    );
    const stopped = await ask<{ messageId: string | null }>({ op: 'sessions.stop', sessionId: ownSession });
    expect(stopped.messageId).toBe(replyId);
    await until('the local turn ended as stopped', () => turnEnded('s-local', replyId, 'message.stopped'), 15_000);
    expectWholeTurn('s-local', replyId, 'message.stopped');
    // Nothing running: a stop answers that it stopped nothing.
    expect((await ask<{ messageId: string | null }>({ op: 'sessions.stop', sessionId: ownSession })).messageId).toBe(
      null,
    );
    await ask({ op: 'events.unsubscribe', subscriptionId: 's-local' });
  }, 30_000);

  // ── §17 ──
  const sendFile = (projectId: string, path: string, offer?: boolean) =>
    local<{
      sent?: boolean;
      refusal?: string;
      placement?: string;
      fileId?: string;
      offerId?: string;
      launchSiteJobId?: string;
      error?: { message: string };
    }>('POST', `/v1/app-link/projects/${projectId}/job/files`, offer === true ? { path, offer } : { path });

  async function checkJobFiles(): Promise<void> {
    hub.jobs = [
      {
        id: '21',
        businessId: 'biz-2',
        businessName: 'Harbor Works',
        title: 'Job 21',
        code: 'SW-21',
        phase: 'Build',
        status: 'ACTIVE',
        archived: false,
        projectManager: null,
      },
    ];
    const folder = (await folderOfProject(server.built.services, alpha.id)) ?? '';
    await mkdir(join(folder, 'docs'), { recursive: true });
    const bytes = randomBytes(20_000);
    await writeFile(join(folder, 'docs', 'spec.txt'), bytes);
    await writeFile(join(folder, '.env'), 'TOKEN=abc\n');
    try {
      expect(
        (await local('PUT', `/v1/app-link/projects/${alpha.id}/job`, { launchSiteJobId: '21', businessId: 'biz-2' }))
          .status,
      ).toBe(200);
      const placedBefore = tx.jobFiles.length;
      const sent = await sendFile(alpha.id, 'docs/spec.txt');
      expect(sent.status, JSON.stringify(sent.json)).toBe(200);
      expect(sent.json).toMatchObject({ sent: true, placement: 'placed', launchSiteJobId: '21' });
      const kept = tx.jobFiles.at(-1);
      expect(tx.jobFiles.length).toBe(placedBefore + 1);
      expect(kept).toMatchObject({ name: 'spec.txt', mimeType: 'text/plain', launchSiteJobId: '21' });
      expect(kept?.bytes.equals(bytes)).toBe(true);
      // The hub's own gate refuses (no `files.upload` on the job): shown as sent: false with its code, nothing placed.
      tx.refuseJobFiles = { status: 403, code: 'files-not-permitted' };
      const denied = await sendFile(alpha.id, 'docs/spec.txt');
      tx.refuseJobFiles = null;
      expect(denied.json).toMatchObject({ sent: false, refusal: 'files-not-permitted' });
      expect(tx.jobFiles.length).toBe(placedBefore + 1);
      // The hub is still placing an earlier send of the same file: refused by name, nothing placed or offered.
      tx.refuseJobFiles = { status: 409, code: 'transfer-in-flight' };
      const inFlight = await sendFile(alpha.id, 'docs/spec.txt');
      tx.refuseJobFiles = null;
      expect(inFlight.json).toMatchObject({ sent: false, refusal: 'transfer-in-flight' });
      expect(tx.jobFiles.length).toBe(placedBefore + 1);
      // After the direct add is refused the person asks the job's file manager: the hub files a request (`offered`
      // with its id), the same bytes, and still places nothing in the job's files.
      tx.refuseJobFiles = { status: 403, code: 'files-not-permitted' };
      tx.allowOffers = true;
      const offersBefore = tx.jobOffers.length;
      const offered = await sendFile(alpha.id, 'docs/spec.txt', true);
      tx.refuseJobFiles = null;
      tx.allowOffers = false;
      expect(offered.json, JSON.stringify(offered.json)).toMatchObject({
        sent: true,
        placement: 'offered',
        launchSiteJobId: '21',
        offerId: `offer-${String(offersBefore + 1)}`,
      });
      expect(tx.jobOffers.length).toBe(offersBefore + 1);
      expect(tx.jobOffers.at(-1)?.bytes.equals(bytes)).toBe(true);
      expect(tx.jobFiles.length).toBe(placedBefore + 1);
      // Refused here, before anything leaves: outside the project, an environment file, a missing file.
      const opened = tx.transfers.size;
      expect((await sendFile(alpha.id, '../outside.txt')).status).toBe(409);
      expect((await sendFile(alpha.id, '.env')).status).toBe(409);
      expect((await sendFile(alpha.id, 'docs/missing.txt')).status).toBe(404);
      expect(tx.transfers.size).toBe(opened);
      // A hidden project is not there.
      expect((await sendFile(hidden.id, 'docs/spec.txt')).status).toBe(404);
    } finally {
      await local('DELETE', `/v1/app-link/projects/${alpha.id}/job`);
    }
    // No job link here: nothing is sent at all (the hub is never asked to take a file for a project it does not know).
    const opened = tx.transfers.size;
    const unlinked = await sendFile(alpha.id, 'docs/spec.txt');
    expect(unlinked.json).toMatchObject({ sent: false, refusal: 'not-linked' });
    expect(tx.transfers.size).toBe(opened);
  }

  it('§17 a file of a linked project goes to the job’s files; the hub’s refusal is shown as such', async () => {
    await checkJobFiles();
  }, 30_000);

  it('mutant: the offer dropped on the way to the hub is caught', async () => {
    appLinkSeams.honourOffer = () => false;
    await expect(checkJobFiles()).rejects.toThrow();
  }, 30_000);

  it('mutant: a file sent for a project with no job link is caught', async () => {
    appLinkSeams.requireJobLink = () => false;
    await expect(checkJobFiles()).rejects.toThrow();
  }, 30_000);

  // ── §18 ──
  async function checkUnlinkResends(waitMs: number): Promise<void> {
    await ask({ op: 'projects.linkJob', projectId: alpha.id, launchSiteJobId: 'ls-job-9', businessId: 'biz-1' });
    // A stale unlink (another job named) drops nothing and resends nothing.
    const before = hub.projects;
    await ask({ op: 'projects.unlinkJob', projectId: alpha.id, launchSiteJobId: 'ls-job-other' });
    await new Promise((done) => setTimeout(done, 300));
    expect(hub.projects).toBe(before);
    // The real unlink: the hub hears the whole set again, the job gone from it.
    await ask({ op: 'projects.unlinkJob', projectId: alpha.id, launchSiteJobId: 'ls-job-9' });
    await until(
      'the project set resent',
      () => hub.projects !== before && hub.projects?.find((entry) => entry.id === alpha.id)?.job === undefined,
      waitMs,
    );
  }

  it('§18 the hub unlinking a job resends the project set at once; a stale unlink resends nothing', async () => {
    await checkUnlinkResends(5_000);
  }, 30_000);

  it('mutant: the project set not resent after an unlink is caught', async () => {
    appLinkSeams.resendOnUnlink = () => false;
    try {
      await expect(checkUnlinkResends(1_500)).rejects.toThrow();
    } finally {
      await linkedJobOf(server.built.services.db, alpha.id).then(async (held) => {
        if (held !== null) await ask({ op: 'projects.unlinkJob', projectId: alpha.id });
      });
    }
  }, 30_000);

  // ── §9 ──
  it('§9 an unknown op is unsupported; a streaming endpoint through api.call too; a 1.x hub is refused', async () => {
    expect(await refusal({ op: 'shell.exec', command: 'rm -rf /' })).toBe('unsupported');
    expect(
      await refusal({
        op: 'api.call',
        method: 'POST',
        path: `/v1/code/sessions/${sessionId}/messages`,
        body: { content: 'x' },
      }),
    ).toBe('unsupported');
    expect(await refusal({ op: 'api.call', method: 'GET', path: '/v1/../etc/passwd' })).toBe('invalid');
    expect((await local<AppLinkStatus>('DELETE', '/v1/app-link')).json.state).toBe('unlinked');
    const old = new StandInHub({ apiVersion: '1.1' });
    await old.start();
    try {
      const refused = await local<{ error: { message: string } }>('POST', '/v1/app-link/pair', {
        hubUrl: old.url,
        code: old.issueCode(),
      });
      expect(refused.status).toBe(409);
      expect(refused.json.error.message).toMatch(/1\.1/);
    } finally {
      await old.stop();
    }
  });
});
