/**
 * Incident 2026-12-01: a Cuck Code self-update restarted the engine for 3 minutes; browsers with the hub page open
 * asked AutoHUB to refresh its session over and over (one Chrome up to 66 times a minute), which spent the hub's
 * refresh limit and locked everyone out. The hub page's worker read every request that could not reach the engine as
 * "where is the engine now?", and on the hub page that question was always "renew the hub's sign-in": a network
 * failure asked the hub, and a refusal was asked again at the very next failing request, per tab, with no backoff.
 *
 * Real pieces: HttpBackend (the worker's transport), `reaskLocalEngine` (the main thread's answer), the hub bridge
 * with its refresh rules, and two "tabs" sharing one record and one lock, as the hub origin's tabs do. Fakes: the
 * relay (`fetch`) and the hub's page (it answers `cuck-hub:refresh-session`).
 *
 *  1. An engine restart under an open hub page (network failures, the relay's 503 `engine-unavailable` with
 *     Retry-After, a 502) asks the hub to refresh 0 times; the requests fail as unreachable and work again after.
 *  2. A genuine expiry (the relay's 401) in two tabs at once asks the hub ONCE, and every request then succeeds.
 *  3. A refused renewal (the hub rate-limited it, Retry-After 20 s) is asked again only after the wait, by one tab,
 *     and after 4 refusals in a row not at all for the quiet period, however many requests fail meanwhile; the
 *     person's own "Sign in again" still asks, and a new hub sign-in (another CSRF cookie) starts over.
 * Each fails on the code before the fix (cc-acf04b04): 1 asks on every network failure, 2 asks once per tab, 3 asks
 * at every failing request.
 */
import { describe, expect, it } from 'vitest';
import { HUB } from '../../../config/hub.ts';
import { HttpBackend, type EngineTarget } from '../../../src/api/worker/http-backend.ts';
import type { EngineLossReason } from '../../../src/api/worker/local-engine.ts';
import { reaskLocalEngine } from '../../../src/app/local-engine.ts';
import { createHubBridge, HUB_MESSAGE, type HubBridgeEnvironment } from '../../../src/platform/hub.ts';
import {
  HUB_REFRESH_POLICY,
  type HubRefreshShared,
  type HubRefreshState,
} from '../../../src/platform/hub-session-refresh.ts';
import type { PlatformHub } from '../../../src/platform/types.ts';
import { withClient } from '../api/backend-client.ts';

const ORIGIN = 'https://hub.example';
const CSRF = 'c5'.repeat(32);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** What the hub origin's tabs share: one record, one lock (Web Locks run one task at a time). */
function sharedOrigin(): HubRefreshShared {
  let state: HubRefreshState | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  return {
    exclusive: <T>(task: () => Promise<T>): Promise<T> => {
      const run = chain.then(task, task);
      chain = run.catch(() => undefined);
      return run;
    },
    read: () => state,
    write: (next) => {
      state = next;
    },
  };
}

/** The relay and the engine behind it, and the hub's sign-in. */
function world() {
  const relay = {
    engine: 'up' as 'up' | 'restarting',
    signedIn: true,
    csrf: CSRF,
    /** How the hub's page answers a refresh: renew, or refuse (rate-limited, with its Retry-After). */
    hubAnswers: 'renew' as 'renew' | 'refuse',
    asks: [] as { tab: string; at: number }[],
    clock: 1_000_000,
    failures: 0,
  };
  let turn = 0;
  const fetch = (): Promise<Response> => {
    if (!relay.signedIn) return Promise.resolve(json({ error: 'server-sign-in-needed' }, 401));
    if (relay.engine === 'restarting') {
      relay.failures += 1;
      turn += 1;
      // What a page sees while the engine restarts: the connection dropped, the relay's 503, a proxy's 502.
      if (turn % 3 === 0) return Promise.reject(new TypeError('Failed to fetch'));
      if (turn % 3 === 1) return Promise.resolve(json({ error: 'engine-unavailable' }, 503, { 'retry-after': '2' }));
      return Promise.resolve(new Response('Bad Gateway', { status: 502 }));
    }
    return Promise.resolve(json({ projects: [] }));
  };

  /** One browser tab with the hub page open: its frame's bridge, platform and worker transport. */
  const tab = (name: string, shared: HubRefreshShared) => {
    const listeners = new Set<(event: MessageEvent) => void>();
    const parent = {
      postMessage: (message: { type: string; id: string }) => {
        if (message.type !== HUB_MESSAGE.refreshSession) return;
        relay.asks.push({ tab: name, at: relay.clock });
        queueMicrotask(() => {
          const renew = relay.hubAnswers === 'renew';
          if (renew) relay.signedIn = true;
          const answer = {
            type: HUB_MESSAGE.sessionRefreshed,
            id: message.id,
            ok: renew,
            ...(renew ? {} : { retryAfterMs: 20_000 }),
          };
          for (const listener of listeners) listener({ data: answer, origin: ORIGIN, source: parent } as MessageEvent);
        });
      },
    } as unknown as Pick<Window, 'postMessage'>;
    const env: HubBridgeEnvironment = {
      self: {
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.delete(listener),
      } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>,
      parent,
      origin: ORIGIN,
      parentPage: () => `${ORIGIN}/plugins/cuck`,
      framePage: () => `${ORIGIN}${HUB.frameBase}`,
      timeoutMs: 200,
      now: () => relay.clock,
      refreshShared: shared,
      csrf: () => relay.csrf,
      random: () => 0.5,
    };
    const bridge = createHubBridge(env);
    const hub: PlatformHub = {
      apiBase: HUB.apiBase,
      csrfToken: () => relay.csrf,
      refreshSession: (options) => bridge.refreshSession(options),
      pageLink: (path) => path,
      postPath: () => undefined,
      onPath: () => () => undefined,
      business: () => null,
      businessReady: () => Promise.resolve(),
      onBusiness: () => () => undefined,
      previewDoor: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
    };
    const platform = { hub, log: () => undefined };
    const backend = withClient(
      new HttpBackend({
        baseUrl: `${ORIGIN}${HUB.apiBase}`,
        bearer: null,
        extraHeaders: { 'x-csrf-token': CSRF },
        fetch,
        // The worker's `engine.lost` → the main thread's answer → `retargetEngine` (api.worker's engineTarget).
        reacquire: async (reason: EngineLossReason): Promise<EngineTarget | null> => {
          const init = await reaskLocalEngine(platform, reason);
          return init === null
            ? null
            : {
                baseUrl: `${ORIGIN}${init.baseUrl}`,
                bearer: null,
                extraHeaders: init.extraHeaders ?? {},
                ...(init.renewed === true ? { renewed: true } : {}),
              };
        },
      }),
    );
    return { backend, hub };
  };
  return { relay, tab };
}

const settle = (requests: Promise<unknown>[]) => Promise.allSettled(requests);

describe('the hub page during an engine restart and a session expiry', () => {
  it('1. an engine restart under an open hub page asks the hub to refresh 0 times', async () => {
    const { relay, tab } = world();
    const shared = sharedOrigin();
    const tabs = [tab('a', shared), tab('b', shared)];
    relay.engine = 'restarting';
    // Three minutes of every panel retrying and the reconnect banner polling, in both tabs.
    for (let second = 0; second < 180; second += 3) {
      relay.clock += 3_000;
      const results = await settle(
        tabs.flatMap((t) => [t.backend.listScratchProjects(), t.backend.listScratchProjects()]),
      );
      for (const result of results) expect(result.status).toBe('rejected');
    }
    expect(relay.failures).toBeGreaterThanOrEqual(240);
    expect(relay.asks).toEqual([]);
    // The engine is back: the same pages work, still without asking.
    relay.engine = 'up';
    for (const t of tabs) await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(relay.asks).toEqual([]);
  });

  it('1b. the codes say "unreachable", never "signed out"', async () => {
    const { relay, tab } = world();
    const t = tab('a', sharedOrigin());
    relay.engine = 'restarting';
    const codes = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      await t.backend
        .listScratchProjects()
        .catch((error: unknown) => codes.add((error as { body: { code: string } }).body.code));
    }
    expect([...codes].sort()).toEqual(['engine_unreachable', 'network', 'server']);
  });

  it('2. a genuine expiry in two tabs at once asks the hub once', async () => {
    const { relay, tab } = world();
    const shared = sharedOrigin();
    const tabs = [tab('a', shared), tab('b', shared)];
    relay.signedIn = false;
    const results = await settle(tabs.flatMap((t) => Array.from({ length: 5 }, () => t.backend.listScratchProjects())));
    expect(results.map((r) => r.status)).toEqual(Array.from({ length: 10 }, () => 'fulfilled'));
    expect(relay.asks).toHaveLength(1);
  });

  it('3. a refused renewal waits (Retry-After, backoff, jitter) across both tabs, then goes quiet', async () => {
    const { relay, tab } = world();
    const shared = sharedOrigin();
    const tabs = [tab('a', shared), tab('b', shared)];
    relay.signedIn = false;
    relay.hubAnswers = 'refuse';
    // Ten minutes of both tabs failing every second (polls, retries, the realtime reconnect).
    for (let second = 0; second < 600; second += 1) {
      relay.clock += 1_000;
      await settle(tabs.map((t) => t.backend.listScratchProjects()));
    }
    // Asked at most giveUpAfter times in ten minutes (the code before the fix: at every failing request, ~1200).
    expect(relay.asks).toHaveLength(HUB_REFRESH_POLICY.giveUpAfter);
    // Never sooner than the hub's Retry-After (20 s), whichever tab asked.
    const gaps = relay.asks.slice(1).map((ask, i) => ask.at - (relay.asks[i]?.at ?? 0));
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(20_000);
    // The person presses "Sign in again" in tab b: that asks, past the quiet period, once.
    relay.hubAnswers = 'renew';
    await expect(tabs[1]?.hub.refreshSession({ manual: true })).resolves.toBe(true);
    expect(relay.asks).toHaveLength(HUB_REFRESH_POLICY.giveUpAfter + 1);
    for (const t of tabs) await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
  });

  it('3b. a new hub sign-in (another CSRF cookie) starts over after a give-up', async () => {
    const { relay, tab } = world();
    const t = tab('a', sharedOrigin());
    relay.signedIn = false;
    relay.hubAnswers = 'refuse';
    for (let i = 0; i < 200; i += 1) {
      relay.clock += 1_000;
      await t.backend.listScratchProjects().catch(() => undefined);
    }
    expect(relay.asks).toHaveLength(HUB_REFRESH_POLICY.giveUpAfter);
    relay.csrf = 'd7'.repeat(32);
    relay.hubAnswers = 'renew';
    await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(relay.asks).toHaveLength(HUB_REFRESH_POLICY.giveUpAfter + 1);
  });
});
