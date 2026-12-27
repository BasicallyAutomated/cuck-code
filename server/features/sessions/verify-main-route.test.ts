/**
 * verify-main-route (main-turn Auto, A2.39 for the main turn; the parity build's decision of 2026-11-22). The real
 * local engine as server/main.ts starts it (`startServer(config, LOCAL_MODULES)`, SQLite, loopback with a launch
 * token), its sessions on a scripted model through the hosting seam (`setSessionHosting`, opted in to routing like the
 * app's own hosting): the Fast router's call answers the entry the test names, the main call records the model and
 * effort it was asked for. The organisation's ladder is written through the API (quick · steady · deep · apex):
 *
 *   §1  no model picked, routing on (the shipped default): ONE router call, the reply asks for the entry's model and
 *       effort, and starts with a `model_route` part (entry, place, model, effort, the router's why), kept on the reply
 *   §2  the person's /effort wins over the entry's; a model the person picked always wins (no router call, no part)
 *   §3  Frontier stays closed to the router: its pick of `apex` falls back to the rules' entry (steady, source `rule`)
 *   §4  a failed reply (the model threw) moves the next reply up ONE entry with no router call (`escalation`); a refused
 *       one too; after a reply that worked the router places the next one again
 *   §5  `modelId: 'auto'` routes even with the session's routing off
 *
 * Negative control: the session's routing off and no model picked — no router call, the host's default (no model in the
 * request) and no part, exactly as before. Mutant: a failed reply that does not climb (`climbAfterFailure` off) is
 * caught by §4.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession, CursorPage, Message, ModelRoutePart } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { mainRouteSeams, resetMainRouteSeams } from './main-route.ts';

const TOKEN = randomBytes(24).toString('hex');
const LADDER = [
  { id: 'quick', modelId: 'anthropic/claude-haiku-5-5', effort: 'low', description: 'Look-ups.', examples: [] },
  { id: 'steady', modelId: 'anthropic/claude-sonnet-5-5', effort: 'high', description: 'Most coding.', examples: [] },
  { id: 'deep', modelId: 'anthropic/claude-opus-5-5', effort: 'max', description: 'Hard design.', examples: [] },
  { id: 'apex', modelId: 'anthropic/claude-fable-5-1', effort: 'max', description: 'The hardest.', examples: [] },
] as const;

interface Asked {
  readonly kind: 'router' | 'main';
  readonly modelId: string | null;
  readonly effort: string | null;
}

/** What the model was asked, in order. */
const asked: Asked[] = [];
/** The entry the router answers next. */
let routerPick = 'steady';
/** How the next main call ends. */
let nextMain: 'ok' | 'throw' | 'refuse' = 'ok';

const finished = (stopReason: 'end_turn' | 'refusal'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

const model: ModelPort = {
  async *stream(request) {
    await new Promise((done) => setTimeout(done, 2));
    const effort = (request as { readonly effort?: string | null }).effort ?? null;
    if (request.tier?.reason === 'ladder router') {
      asked.push({ kind: 'router', modelId: request.modelId, effort });
      yield { type: 'text.delta', text: JSON.stringify({ entry: routerPick, reason: `matches ${routerPick}` }) };
      yield finished('end_turn');
      return;
    }
    asked.push({ kind: 'main', modelId: request.modelId, effort });
    const end = nextMain;
    nextMain = 'ok';
    if (end === 'throw') throw new Error('the vendor answered 529');
    yield { type: 'text.delta', text: 'Done.' };
    yield finished(end === 'refuse' ? 'refusal' : 'end_turn');
  },
};

describe('verify-main-route (main-turn Auto over the routing ladder)', () => {
  let dir: string;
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

  async function newSession(): Promise<string> {
    const made = await local<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, { toolHost: 'server' });
    expect(made.status).toBeLessThan(300);
    return made.json.id;
  }

  /** One message, its reply read to the end: what the model was asked during it and the route part, if any. */
  async function send(sessionId: string, extra: { modelId?: string; effort?: string } = {}) {
    const from = asked.length;
    const reply = randomUUID();
    const res = await fetch(`${server.url}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        clientMessageId: randomUUID(),
        assistantClientMessageId: reply,
        content: 'fix it',
        ...extra,
      }),
    });
    const text = await res.text();
    const events = text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as { type: string; part?: { type?: string } });
    const part = events.find((event) => event.part?.type === 'model_route')?.part as ModelRoutePart | undefined;
    return { asked: asked.slice(from), part, events };
  }

  const routerCalls = (list: readonly Asked[]) => list.filter((entry) => entry.kind === 'router').length;
  const mainCall = (list: readonly Asked[]) => list.find((entry) => entry.kind === 'main');

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-main-route-'));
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
    const ladder = await local('PUT', '/v1/models/ladder', { entries: LADDER });
    expect(ladder.status, JSON.stringify(ladder.json)).toBe(200);
    project = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Route', source: { kind: 'empty' } }))
      .json;
  }, 60_000);

  afterAll(async () => {
    setSessionHosting(server.built.services, null);
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    resetMainRouteSeams();
    routerPick = 'steady';
    nextMain = 'ok';
  });

  it('§1 no pick with routing on: one router call, the entry’s model and effort, a model_route part kept', async () => {
    const sessionId = await newSession();
    const turn = await send(sessionId);
    expect(routerCalls(turn.asked)).toBe(1);
    expect(mainCall(turn.asked)).toMatchObject({ modelId: 'anthropic/claude-sonnet-5-5', effort: 'high' });
    expect(turn.part).toMatchObject({
      entryId: 'steady',
      position: 2,
      entries: 4,
      modelId: 'anthropic/claude-sonnet-5-5',
      effort: 'high',
      source: 'router',
    });
    expect(turn.part?.reason).toContain('matches steady');
    const page = await local<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=10`);
    const reply = page.json.data.find((message) => message.role === 'assistant');
    expect(reply?.parts?.some((part) => part.type === 'model_route')).toBe(true);
  });

  it('§2 the person’s effort wins over the entry’s; a picked model always wins', async () => {
    const sessionId = await newSession();
    const effort = await send(sessionId, { effort: 'low' });
    expect(mainCall(effort.asked)).toMatchObject({ modelId: 'anthropic/claude-sonnet-5-5', effort: 'low' });
    const picked = await send(sessionId, { modelId: 'anthropic/claude-opus-5-5' });
    expect(routerCalls(picked.asked)).toBe(0);
    expect(mainCall(picked.asked)?.modelId).toBe('anthropic/claude-opus-5-5');
    expect(picked.part).toBeUndefined();
  });

  it('§3 Frontier stays closed to the router: its pick falls back to the rules’ entry', async () => {
    routerPick = 'apex';
    const turn = await send(await newSession());
    expect(mainCall(turn.asked)?.modelId).toBe('anthropic/claude-sonnet-5-5');
    expect(turn.part).toMatchObject({ entryId: 'steady', source: 'rule' });
  });

  async function checkClimb(): Promise<void> {
    const sessionId = await newSession();
    routerPick = 'quick';
    nextMain = 'throw';
    const failed = await send(sessionId);
    expect(mainCall(failed.asked)?.modelId).toBe('anthropic/claude-haiku-5-5');
    const climbed = await send(sessionId);
    expect(routerCalls(climbed.asked)).toBe(0);
    expect(mainCall(climbed.asked)?.modelId).toBe('anthropic/claude-sonnet-5-5');
    expect(climbed.part).toMatchObject({ entryId: 'steady', source: 'escalation' });
    expect(climbed.part?.reason).toContain('the last reply failed on quick');
    // A refusal climbs too (the router places this one on steady; the model refuses; the next runs on deep).
    routerPick = 'steady';
    nextMain = 'refuse';
    const refused = await send(sessionId);
    expect(mainCall(refused.asked)?.modelId).toBe('anthropic/claude-sonnet-5-5');
    const again = await send(sessionId);
    expect(mainCall(again.asked)?.modelId).toBe('anthropic/claude-opus-5-5');
    expect(again.part?.reason).toContain('refused');
    // After a reply that worked, the router places the next one again.
    const fresh = await send(sessionId);
    expect(routerCalls(fresh.asked)).toBe(1);
    expect(fresh.part?.source).toBe('router');
  }

  it('§4 a failed or refused reply moves the next one up one entry; then the router routes again', async () => {
    await checkClimb();
  });

  it('§5 `auto` routes even with the session’s routing off', async () => {
    const sessionId = await newSession();
    const off = await local('PUT', '/v1/models/routing-mode', { scope: 'session', id: sessionId, mode: 'off' });
    expect(off.status).toBe(200);
    const turn = await send(sessionId, { modelId: 'auto' });
    expect(routerCalls(turn.asked)).toBe(1);
    expect(mainCall(turn.asked)?.modelId).toBe('anthropic/claude-sonnet-5-5');
    expect(turn.part?.entryId).toBe('steady');
  });

  it('negative control: routing off and no pick runs on the host’s default, unrouted, as before', async () => {
    const sessionId = await newSession();
    await local('PUT', '/v1/models/routing-mode', { scope: 'session', id: sessionId, mode: 'off' });
    const turn = await send(sessionId);
    expect(routerCalls(turn.asked)).toBe(0);
    expect(mainCall(turn.asked)).toMatchObject({ modelId: null, effort: null });
    expect(turn.part).toBeUndefined();
  });

  it('mutant: a failed reply that does not climb is caught by §4', async () => {
    mainRouteSeams.climbAfterFailure = () => false;
    await expect(checkClimb()).rejects.toThrow();
  });
});
