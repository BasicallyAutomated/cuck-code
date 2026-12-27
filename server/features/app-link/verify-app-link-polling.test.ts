/**
 * verify-app-link-polling (2026-11-23: apphost's Cuck Code answered its own page "Too many requests"). The real
 * local engine (`startServer(config, LOCAL_MODULES)`, SQLite, loopback, launch token, RATE_LIMIT_PER_MINUTE=300)
 * linked to the 2.1 stand-in hub (./testing/stand-in-hub.ts). Every /v1 request is counted where the limiter counts
 * it (its counters, core/http/rate-limit.ts › `countedRequests`), so a count is exactly what the limiter saw.
 *
 *   §1 N idle session subscriptions make (about) no /v1 requests over a fixed window. Before: each asked the Code API
 *      twice every 400 ms (~300 a minute each, all as 127.0.0.1); the mutant restoring that loop is caught.
 *   §2 a turn the person starts on this computer still reaches the hub's subscription within about a second (it wakes
 *      on the turn this process opens); the mutant that drops the wake waits for the slow backstop and is caught.
 *   §3 `events.unsubscribe` ends a subscription and its loop (a later turn of its session is not relayed); a dropped
 *      stream ends every one (none left behind for a hub that does not resubscribe).
 *   §4 subscriptions are capped per topic: the oldest past the cap ends, told `events.ended`; the mutant is caught.
 *   §5 the link and the browser have separate buckets: the link over the browser's limit leaves the browser served,
 *      and the browser over its limit leaves the link served; the mutant (one shared bucket) is caught.
 *   §6 the per-client key: one of this process's forwarders (the LAN page) names its client in X-Forwarded-For with
 *      its mark and each client counts on its own; X-Forwarded-For from a network peer, or from a loopback peer
 *      without the mark (`ssh -L`, socat), is never believed.
 *   §7 a turn opened WHILE a subscription is being placed (between its list read and its store read) is relayed at
 *      once; the mutant restoring the old read order (the turn taken for history, never relayed) is caught.
 *   §8 turns the store holds but the list's page does not (older than its 100) are never relayed as new by the
 *      backstop (checked by a manual mutant dropping placing's store pass).
 *
 * The before/after numbers go to the console with VERIFY_NUMBERS=1.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkEvent, AppLinkHubRequest, AppLinkJson } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { forwardedFor } from '../../core/http/client-ip.ts';
import { countedRequests, resetRateLimits } from '../../core/http/rate-limit.ts';
import { MAX_SUBSCRIPTIONS_PER_TOPIC, relayFor, storedReplyIds } from './events.ts';
import { LINK_RATE_FACTOR } from './hub-calls.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';

const TOKEN = randomBytes(24).toString('hex');
const LIMIT = 300;
const IDLE_WINDOW_MS = 6_000;
const say = (...parts: unknown[]): void => {
  if (process.env['VERIFY_NUMBERS'] === '1') console.log('[polling]', ...parts);
};

const model: ModelPort = {
  async *stream(request) {
    for (const word of ['Echo:', ' fine']) {
      await new Promise((done) => setTimeout(done, 20));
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

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(20);
  }
  throw new Error(`timed out waiting for: ${what}`);
}

const typeOf = (event: AppLinkEvent): unknown => (event.event as { type?: unknown } | null)?.type;

describe('verify-app-link-polling (idle subscriptions, separate rate buckets)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;
  let alpha: CodeProject;
  /** A fresh rate-limit window: the counters emptied (moving the clock would break the link's signed batches). */
  async function freshWindow(): Promise<void> {
    resetRateLimits(server.built.services.db);
    await Promise.resolve();
  }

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

  /** Every /v1 request the limiter has counted, in every bucket and window. */
  async function requestsCounted(): Promise<number> {
    await Promise.resolve();
    return countedRequests(server.built.services.db);
  }

  const eventsOf = (subscriptionId: string) => hub.events.get(subscriptionId) ?? [];
  const newSession = async () =>
    (await local<CodeSession>('POST', `/v1/code/projects/${alpha.id}/sessions`, { toolHost: 'server' })).json.id;
  const subscribe = (subscriptionId: string, sessionId: string) =>
    ask({ op: 'events.subscribe', subscriptionId, topic: { kind: 'session', sessionId } });
  const unsubscribe = (subscriptionId: string) => ask({ op: 'events.unsubscribe', subscriptionId });

  /** The person starts a turn on this computer (the Code tab's own call); answers its reply id. */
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

  const connected = () =>
    until('connected', async () => (await status()).state === 'connected' && hub.openStreams === 1);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-polling-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'files', 'rows', 'transfers', 'api', 'events'],
    });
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
      RATE_LIMIT_PER_MINUTE: String(LIMIT),
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LLM_FAKE_DELAY_MS: '20',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    setSessionHosting(server.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    alpha = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } })).json;
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await connected();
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

  // ── §1 ──
  const IDLE = 4;
  let idleSessions: string[] = [];

  /** N idle subscriptions; the /v1 requests counted over the window, per subscription per minute. */
  async function idleRate(tag: string): Promise<number> {
    await freshWindow();
    if (idleSessions.length === 0) idleSessions = await Promise.all(Array.from({ length: IDLE }, () => newSession()));
    const ids = idleSessions.map((_, n) => `${tag}-${String(n)}`);
    for (const [n, sessionId] of idleSessions.entries()) await subscribe(ids[n] as string, sessionId);
    await sleep(200);
    const before = await requestsCounted();
    await sleep(IDLE_WINDOW_MS);
    const made = (await requestsCounted()) - before;
    for (const id of ids) await unsubscribe(id);
    const perMinute = (made / IDLE) * (60_000 / IDLE_WINDOW_MS);
    say(`${tag}: ${String(made)} /v1 requests in ${String(IDLE_WINDOW_MS)} ms from ${String(IDLE)} idle subscriptions`);
    say(`${tag}: ${perMinute.toFixed(1)} requests a minute per idle subscription`);
    return made;
  }

  it('§1 idle session subscriptions make no /v1 requests', async () => {
    const made = await idleRate('idle');
    expect(made).toBeLessThanOrEqual(1);
  }, 30_000);

  it('mutant: the 400 ms API poll restored (the base) is caught', async () => {
    appLinkSeams.pollDiscovery = () => true;
    const made = await idleRate('poll');
    // Base: 2 requests per 400 ms per subscription, ~5 a second each.
    expect(made).toBeGreaterThan(IDLE * (IDLE_WINDOW_MS / 400));
  }, 30_000);

  // ── §2 ──
  /** A turn started on this computer while the subscription idles: ms until its first event is at the hub. */
  async function localTurnLatency(tag: string): Promise<number> {
    await freshWindow();
    const sessionId = await newSession();
    await subscribe(tag, sessionId);
    await sleep(300);
    const started = Date.now();
    const replyId = await localTurn(sessionId, 'are you there');
    try {
      await until(
        'the local turn reached the hub',
        () => eventsOf(tag).some((e) => e.id.startsWith(`${replyId}:`)),
        1_500,
      );
      const latency = Date.now() - started;
      await until('the turn ended at the hub', () =>
        eventsOf(tag).some((e) => e.id.startsWith(`${replyId}:`) && typeOf(e) === 'message.completed'),
      );
      say(`${tag}: a local turn reached the hub in ${String(latency)} ms`);
      return latency;
    } finally {
      await unsubscribe(tag).catch(() => undefined);
    }
  }

  it('§2 a turn started on this computer reaches the hub within about a second', async () => {
    expect(await localTurnLatency('wake')).toBeLessThan(1_500);
  }, 30_000);

  it('mutant: no wake on an opened turn (backstop only) is caught', async () => {
    appLinkSeams.wakeOnOpenedTurn = () => false;
    await expect(localTurnLatency('nowake')).rejects.toThrow(/timed out/);
  }, 30_000);

  // ── §3 ──
  it('§3 unsubscribe ends the loop; a dropped stream ends every subscription', async () => {
    await freshWindow();
    const relay = relayFor(server.built.services);
    const sessionId = await newSession();
    await subscribe('gone', sessionId);
    const size = relay.size;
    expect((await unsubscribe('gone')) as { ended: boolean }).toMatchObject({ ended: true });
    expect(relay.size).toBe(size - 1);
    const replyId = await localTurn(sessionId, 'nobody follows this');
    await sleep(1_000);
    expect(eventsOf('gone').some((e) => e.id.startsWith(`${replyId}:`))).toBe(false);

    await subscribe('a', sessionId);
    await subscribe('b', await newSession());
    expect(relay.size).toBeGreaterThanOrEqual(2);
    hub.dropStreams();
    await until('every subscription ended with the stream', () => relay.size === 0, 5_000);
    await connected();
    // The stand-in resubscribes nothing: nothing is left running for it.
    await sleep(300);
    expect(relay.size).toBe(0);
  }, 30_000);

  // ── §4 ──
  async function checkCap(tag: string): Promise<void> {
    await freshWindow();
    const relay = relayFor(server.built.services);
    const sessionId = await newSession();
    const ids = Array.from({ length: MAX_SUBSCRIPTIONS_PER_TOPIC + 2 }, (_, n) => `${tag}-${String(n)}`);
    try {
      for (const id of ids) await subscribe(id, sessionId);
      expect(relay.size).toBe(MAX_SUBSCRIPTIONS_PER_TOPIC);
      await until(
        'the two oldest were told',
        () => ids.slice(0, 2).every((id) => hub.endedSubscriptions.has(id)),
        3_000,
      );
      expect(ids.slice(2).some((id) => hub.endedSubscriptions.has(id))).toBe(false);
    } finally {
      for (const id of ids) await unsubscribe(id).catch(() => undefined);
    }
  }

  it('§4 subscriptions to one topic are capped (the oldest ends, told)', async () => {
    await checkCap('cap');
  }, 30_000);

  it('mutant: no cap is caught', async () => {
    appLinkSeams.capSubscriptions = () => false;
    await expect(checkCap('nocap')).rejects.toThrow();
  }, 30_000);

  // ── §5 ──
  const hubRead = () =>
    ask<{ status: number }>({ op: 'api.call', method: 'GET', path: `/v1/code/projects/${alpha.id}` });
  const browserRead = async () => (await local<unknown>('GET', `/v1/code/projects/${alpha.id}`)).status;

  async function checkSeparateBuckets(): Promise<void> {
    await freshWindow();
    // The link past the browser's whole limit: every call answered, and the browser is still served.
    const hubStatuses: number[] = [];
    for (let n = 0; n < LIMIT + 20; n += 1) hubStatuses.push((await hubRead()).status);
    expect(hubStatuses.filter((s) => s !== 200)).toEqual([]);
    expect(await browserRead()).toBe(200);
    // The browser past its limit: refused, and the link is still served.
    let refused = false;
    for (let n = 0; n < 2 * LIMIT + 10 && !refused; n += 1) refused = (await browserRead()) === 429;
    expect(refused).toBe(true);
    expect((await hubRead()).status).toBe(200);
    say(
      `separate buckets: the link made ${String(LIMIT + 21)} calls (its limit ${String(LIMIT * LINK_RATE_FACTOR)}) and the browser was served`,
    );
  }

  it('§5 the link and the browser count in separate buckets', async () => {
    await checkSeparateBuckets();
  }, 60_000);

  it('mutant: one shared per-IP bucket (the base) is caught', async () => {
    appLinkSeams.linkRateBucket = () => false;
    await expect(checkSeparateBuckets()).rejects.toThrow();
  }, 60_000);

  // ── §6 ──
  it('§6 each client through the LAN page counts on its own; a network peer’s X-Forwarded-For is ignored', async () => {
    await freshWindow();
    const app = server.built.app;
    // `forwarded`: the client the forwarder names; `mark`: whether it is one of this process's forwarders.
    const from = async (remoteAddress: string, forwarded?: string, mark = true) =>
      (
        await app.inject({
          method: 'GET',
          url: '/v1/status',
          remoteAddress,
          ...(forwarded === undefined
            ? {}
            : { headers: mark ? forwardedFor(forwarded) : { 'x-forwarded-for': forwarded } }),
        })
      ).statusCode;
    // The LAN page forwarding one phone (loopback peer, X-Forwarded-For its address): it alone reaches the limit.
    let refused = false;
    for (let n = 0; n < 2 * LIMIT + 10 && !refused; n += 1) refused = (await from('127.0.0.1', '10.20.1.40')) === 429;
    expect(refused).toBe(true);
    expect(await from('127.0.0.1', '10.20.1.41')).not.toBe(429);
    expect(await from('127.0.0.1')).not.toBe(429);
    // A peer on the network naming the refused phone is itself, not the phone.
    expect(await from('10.20.1.77', '10.20.1.40')).not.toBe(429);
    // …and naming another address does not get it a fresh bucket once it is over its own limit.
    refused = false;
    for (let n = 0; n < 2 * LIMIT + 10 && !refused; n += 1) refused = (await from('10.20.1.77')) === 429;
    expect(refused).toBe(true);
    expect(await from('10.20.1.77', `10.0.0.${String(randomBytes(1)[0] ?? 1)}`)).toBe(429);
    // A loopback peer that is not one of ours (a tunnel passing a client's header through) counts as itself: over its
    // limit, a fresh X-Forwarded-For per request gets it no fresh bucket.
    refused = false;
    for (let n = 0; n < 2 * LIMIT + 10 && !refused; n += 1) refused = (await from('127.0.0.2')) === 429;
    expect(refused).toBe(true);
    for (let n = 0; n < 5; n += 1) expect(await from('127.0.0.2', `10.1.0.${String(n + 1)}`, false)).toBe(429);
  }, 60_000);

  // ── §7 ──
  /** A local turn opened between the placement's list read and its store read: whether it reaches the hub. */
  async function openedWhilePlacing(tag: string): Promise<boolean> {
    await freshWindow();
    const services = server.built.services;
    const sessionId = await newSession();
    let replyId: string | null = null;
    appLinkSeams.afterPlacementList = async (placed) => {
      if (placed !== sessionId || replyId !== null) return;
      const opened = await localTurn(sessionId, 'opened while the subscription was placed');
      replyId = opened;
      await until('its start is saved', async () => (await storedReplyIds(services, sessionId)).includes(opened));
    };
    try {
      await subscribe(tag, sessionId);
      expect(replyId).not.toBeNull();
      await until(
        'the turn reached the hub',
        () => eventsOf(tag).some((e) => e.id.startsWith(`${String(replyId)}:`)),
        2_000,
      );
      say(`${tag}: the turn opened while placing reached the hub`);
      return true;
    } catch (error) {
      if (error instanceof Error && error.message.includes('timed out waiting for: the turn reached')) return false;
      throw error;
    } finally {
      appLinkSeams.afterPlacementList = () => Promise.resolve();
      await unsubscribe(tag).catch(() => undefined);
    }
  }

  it('§7 a turn opened while the subscription is placed is relayed', async () => {
    expect(await openedWhilePlacing('placing')).toBe(true);
  }, 30_000);

  it('mutant: the old read order (the turn taken for history) is caught', async () => {
    appLinkSeams.placeRaceSafe = () => false;
    expect(await openedWhilePlacing('placing-race')).toBe(false);
  }, 30_000);

  // ── §8 ──
  it('§8 turns older than the list page are never relayed as new by the backstop', async () => {
    await freshWindow();
    const db = server.built.services.db;
    const relay = relayFor(server.built.services);
    const sessionId = await newSession();
    const { rows } = await sql<{ user_id: string }>`select user_id from agent_sessions where id = ${sessionId}`.execute(
      db,
    );
    const userId = rows[0]?.user_id;
    expect(userId).toBeDefined();
    // Saved turns the list's page does not show (a long session's oldest): only the store names them.
    const old = [randomUUID(), randomUUID(), randomUUID()];
    for (const [n, runKey] of old.entries()) {
      await sql`insert into agent_turn_events (run_key, session_id, seq, user_id, event, created_at)
        values (${runKey}, ${sessionId}, 1, ${String(userId)}, ${JSON.stringify({ type: 'turn.started', turnId: runKey })},
          ${new Date(Date.UTC(2020, 0, n + 1)).toISOString()})`.execute(db);
    }
    appLinkSeams.backstopMs = () => 50;
    await subscribe('old', sessionId);
    try {
      // Several backstop looks.
      await sleep(800);
      expect(eventsOf('old').filter((e) => old.some((runKey) => e.id.startsWith(`${runKey}:`)))).toEqual([]);
      expect(hub.endedSubscriptions.has('old')).toBe(false);
      // …and it still relays a new one.
      const replyId = await localTurn(sessionId, 'a new turn after the old ones');
      await until(
        'the new turn reached the hub',
        () => eventsOf('old').some((e) => e.id.startsWith(`${replyId}:`)),
        2_000,
      );
      expect(relay.size).toBeGreaterThanOrEqual(1);
    } finally {
      await unsubscribe('old').catch(() => undefined);
    }
  }, 30_000);
});
