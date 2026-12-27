/**
 * verify-app-link-22 (hub API 2.2: parity with the app's own Code tab, the app's half). The real local engine as
 * server/main.ts starts it (`startServer(config, LOCAL_MODULES)`: SQLite, loopback with a launch token), its sessions
 * on a scripted model through the hosting seam (opted in to main-turn Auto like the app's own hosting: the router's call
 * answers `steady`, the main call records the model and effort it was asked for), linked to a stand-in hub that speaks
 * 2.2 (./testing/stand-in-hub.ts):
 *
 *   §1  the handshake agrees `turnOptions`, `crewEvents`, `terminalInput` and `routing`
 *   §2  turnOptions: `sessions.steer` and `sessions.start` carry a model, an effort and context to the turn exactly as the
 *       app's composer does (the model call asks for them); `modelId: 'auto'` routes the turn over the ladder (one router
 *       call, the entry's model) even with the session's routing off, set by the hub through `api.call`
 *   §3  crewEvents: the crew's card (`code.crew`, published as the crew publishes it) comes up on the session's
 *       subscription after the turn event it follows (`<turn>:<offset>+crew<n>`) and on the project's realtime feed
 *   §4  terminalInput: the hub types into a terminal it opened through the link and its output comes up; it resizes it;
 *       a terminal it did not open is `not_found`
 *   §5  routing: the hub reads the ladder and sets a session's routing mode through `api.call`
 *
 * Negative control: the same app linked to a 2.1 hub (the handshake agrees none of the four): `terminals.input` is
 * `unsupported`, a steer's model and effort are dropped (the turn runs exactly as a steer without them: the host's
 * default on a session with routing off), and no crew card comes up.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkCapability,
  AppLinkEvent,
  AppLinkHubRequest,
  AppLinkJson,
  AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject, RealtimeEvent } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';

const TOKEN = randomBytes(24).toString('hex');
const V21: readonly AppLinkCapability[] = [
  'projects',
  'sessions',
  'machines',
  'files',
  'rows',
  'transfers',
  'api',
  'events',
];
const V22: readonly AppLinkCapability[] = [...V21, 'turnOptions', 'crewEvents', 'terminalInput', 'routing'];
const LADDER = [
  { id: 'quick', modelId: 'anthropic/claude-haiku-5-5', effort: 'low', description: 'Look-ups.', examples: [] },
  { id: 'steady', modelId: 'anthropic/claude-sonnet-5-5', effort: 'high', description: 'Most coding.', examples: [] },
];

interface Asked {
  readonly kind: 'router' | 'main';
  readonly modelId: string | null;
  readonly effort: string | null;
}
const asked: Asked[] = [];

const model: ModelPort = {
  async *stream(request) {
    await new Promise((done) => setTimeout(done, 2));
    const effort = (request as { readonly effort?: string | null }).effort ?? null;
    const router = request.tier?.reason === 'ladder router';
    asked.push({ kind: router ? 'router' : 'main', modelId: request.modelId, effort });
    yield { type: 'text.delta', text: router ? '{"entry": "steady", "reason": "most coding"}' : 'Done.' };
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

describe('verify-app-link-22 (hub API 2.2: turn options, crew events, terminal input, routing)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;
  let project: CodeProject;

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

  async function ask<T = AppLinkJson>(request: AppLinkHubRequest | Record<string, unknown>): Promise<T> {
    const reply = await hub.ask(request as AppLinkHubRequest, 8_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}: ${reply.error.message}`);
    return reply.result as T;
  }
  async function refusal(request: Record<string, unknown>): Promise<string> {
    const reply: AppLinkUpItem = await hub.ask(request as unknown as AppLinkHubRequest, 8_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    if (reply.ok) throw new Error(`answered: ${JSON.stringify(reply.result).slice(0, 200)}`);
    return reply.error.code;
  }
  const eventsOf = (subscriptionId: string) => hub.events.get(subscriptionId) ?? [];

  async function linkAs(apiVersion: string, capabilities: readonly AppLinkCapability[]): Promise<void> {
    hub.apiVersion = apiVersion;
    hub.capabilities = capabilities;
    const opened = hub.streamsOpened.length;
    hub.dropStreams();
    await until('the link came back', async () => {
      const now = await status();
      return hub.streamsOpened.length > opened && hub.openStreams === 1 && now.state === 'connected';
    });
  }

  /** A session of the project with its routing mode off (set by the hub), so its host default is the baseline. */
  async function sessionRoutingOff(): Promise<string> {
    const started = await ask<{ sessionId: string }>({ op: 'sessions.start', projectId: project.id });
    const set = await ask<{ status: number }>({
      op: 'api.call',
      method: 'PUT',
      path: '/v1/models/routing-mode',
      body: { scope: 'session', id: started.sessionId, mode: 'off' },
    });
    expect(set.status).toBe(200);
    return started.sessionId;
  }

  /** Steers a turn and waits for its model call: what the model was asked (the main call, the router calls). */
  async function steerAndAsk(sessionId: string, options: Record<string, unknown> = {}) {
    const from = asked.length;
    await ask({ op: 'sessions.steer', sessionId, content: 'fix it', ...options });
    await until('the turn called the model', () => asked.slice(from).some((entry) => entry.kind === 'main'));
    const seen = asked.slice(from);
    return { main: seen.find((entry) => entry.kind === 'main'), routerCalls: seen.filter((e) => e.kind === 'router') };
  }

  function publishCrew(sessionId: string): Promise<void> {
    const crew = { type: 'code.crew', sessionId, crew: { data: [], totals: null } } as unknown as RealtimeEvent;
    return server.built.services.hooks.publishRealtime(server.built.services.db, { users: [LOCAL_USER_ID] }, crew, {
      ephemeral: true,
    });
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-22-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({ apiVersion: '2.2', heartbeatMs: 150, capabilities: V22 });
    await hub.start();
    const config = loadConfig({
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
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(server.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
      routeMainTurn: true,
    });
    expect((await local('PUT', '/v1/models/ladder', { entries: LADDER })).status).toBe(200);
    project = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Parity', source: { kind: 'empty' } }))
      .json;
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until('connected', async () => (await status()).state === 'connected' && hub.openStreams === 1);
  }, 60_000);

  afterAll(async () => {
    resetAppLinkSeams();
    setSessionHosting(server.built.services, null);
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('§1 the handshake agrees the four 2.2 capabilities', async () => {
    expect((await status()).capabilities).toEqual(
      expect.arrayContaining(['turnOptions', 'crewEvents', 'terminalInput', 'routing']),
    );
  });

  it('§2 turnOptions: a steer’s model, effort and context reach the turn; `auto` routes it', async () => {
    const sessionId = await sessionRoutingOff();
    const plain = await steerAndAsk(sessionId);
    expect(plain.main).toMatchObject({ modelId: null, effort: null });
    const fixed = await steerAndAsk(sessionId, {
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'max',
      context: { openFiles: ['src/a.ts'], selection: { path: 'src/a.ts', startLine: 1, endLine: 3 } },
    });
    expect(fixed.main).toMatchObject({ modelId: 'anthropic/claude-haiku-5-5', effort: 'max' });
    expect(fixed.routerCalls).toHaveLength(0);
    const auto = await steerAndAsk(sessionId, { modelId: 'auto' });
    expect(auto.routerCalls).toHaveLength(1);
    expect(auto.main).toMatchObject({ modelId: 'anthropic/claude-sonnet-5-5', effort: 'high' });
    // sessions.start carries them to its first turn too.
    const from = asked.length;
    await ask({
      op: 'sessions.start',
      projectId: project.id,
      prompt: 'start here',
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'low',
    });
    await until('the first turn called the model', () => asked.slice(from).some((entry) => entry.kind === 'main'));
    expect(asked.slice(from).find((entry) => entry.kind === 'main')).toMatchObject({
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'low',
    });
  });

  async function checkCrew(subscriptionId: string): Promise<string> {
    const sessionId = await sessionRoutingOff();
    await ask({ op: 'events.subscribe', subscriptionId, topic: { kind: 'session', sessionId } });
    const { messageId } = await ask<{ messageId: string }>({ op: 'sessions.steer', sessionId, content: 'go' });
    await until('the turn ended at the hub', () =>
      eventsOf(subscriptionId).some((e) => e.id.startsWith(`${messageId}:`) && typeOf(e) === 'message.completed'),
    );
    await publishCrew(sessionId);
    return sessionId;
  }

  it('§3 crewEvents: the crew card comes up on the session topic and the project’s realtime feed', async () => {
    await ask({
      op: 'events.subscribe',
      subscriptionId: 'crew-rt',
      topic: { kind: 'realtime', projectId: project.id },
    });
    const sessionId = await checkCrew('crew-s');
    await until('the crew card came up on the session topic', () =>
      eventsOf('crew-s').some((event) => typeOf(event) === 'code.crew'),
    );
    const card = eventsOf('crew-s').find((event) => typeOf(event) === 'code.crew');
    expect(card?.id).toMatch(/:\d+\+crew1$/);
    expect(hub.eventGaps).toEqual([]);
    await until('the crew card came up on the realtime feed', () =>
      eventsOf('crew-rt').some(
        (event) => typeOf(event) === 'code.crew' && JSON.stringify(event.event).includes(sessionId),
      ),
    );
    expect(eventsOf('crew-rt').find((event) => typeOf(event) === 'code.crew')?.id).toMatch(/^rt:\d+$/);
    await ask({ op: 'events.unsubscribe', subscriptionId: 'crew-s' });
    await ask({ op: 'events.unsubscribe', subscriptionId: 'crew-rt' });
  });

  it('§4 terminalInput: the hub types into a terminal it opened, resizes it; another terminal is not_found', async () => {
    await ask({ op: 'events.subscribe', subscriptionId: 'term', topic: { kind: 'realtime', projectId: project.id } });
    const opened = await ask<{ status: number; body: { id: string } }>({
      op: 'api.call',
      method: 'POST',
      path: `/v1/code/projects/${project.id}/terminals`,
      body: { cols: 80, rows: 24 },
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const terminalId = opened.body.id;
    expect(
      await ask({ op: 'terminals.input', projectId: project.id, terminalId, data: 'echo hub-typed-$((40+2))\n' }),
    ).toEqual({ projectId: project.id, terminalId });
    await until('the typed command’s output came up', () =>
      eventsOf('term').some((event) => JSON.stringify(event.event).includes('hub-typed-42')),
    );
    expect(await ask({ op: 'terminals.resize', projectId: project.id, terminalId, cols: 100, rows: 30 })).toEqual({
      projectId: project.id,
      terminalId,
    });
    expect(
      await refusal({ op: 'terminals.input', projectId: project.id, terminalId: randomUUID(), data: 'ls\n' }),
    ).toBe('not_found');
    expect(await refusal({ op: 'terminals.resize', projectId: project.id, terminalId, cols: 0, rows: 30 })).toBe(
      'invalid',
    );
    await ask({ op: 'events.unsubscribe', subscriptionId: 'term' });
  });

  it('§5 routing: the hub reads the ladder and sets a session’s routing mode through api.call', async () => {
    const ladder = await ask<{ status: number; body: { entries: { id: string }[] } }>({
      op: 'api.call',
      method: 'GET',
      path: '/v1/models/ladder',
    });
    expect(ladder.body.entries.map((entry) => entry.id)).toEqual(['quick', 'steady']);
    const sessionId = await sessionRoutingOff();
    const view = await ask<{ status: number; body: { effective: string } }>({
      op: 'api.call',
      method: 'GET',
      path: '/v1/models/routing-mode',
      query: { projectId: project.id, sessionId },
    });
    expect(view.body.effective).toBe('off');
  });

  it('negative control: a 2.1 hub gets none of them; a steer without options runs as before', async () => {
    await linkAs('2.1', V21);
    expect((await status()).capabilities).not.toEqual(expect.arrayContaining(['turnOptions']));
    for (const capability of ['turnOptions', 'crewEvents', 'terminalInput', 'routing'])
      expect((await status()).capabilities).not.toContain(capability);
    expect(await refusal({ op: 'terminals.input', projectId: project.id, terminalId: randomUUID(), data: 'x' })).toBe(
      'unsupported',
    );
    const sessionId = await sessionRoutingOff();
    const dropped = await steerAndAsk(sessionId, { modelId: 'anthropic/claude-haiku-5-5', effort: 'max' });
    expect(dropped.main).toMatchObject({ modelId: null, effort: null });
    expect(dropped.routerCalls).toHaveLength(0);
    await checkCrew('crew-21');
    await new Promise((done) => setTimeout(done, 800));
    expect(eventsOf('crew-21').some((event) => typeOf(event) === 'code.crew')).toBe(false);
    await linkAs('2.2', V22);
  });
});
