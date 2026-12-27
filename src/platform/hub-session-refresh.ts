/**
 * When the hub page may ask the hub to renew its sign-in (`cuck-hub:refresh-session`), across every tab of the hub's
 * origin (incident 2026-12-01: an engine restart, then one browser asked the hub to refresh up to 66 times a minute,
 * which spent AutoHUB's refresh limit and locked everyone out).
 *
 * Only a refused sign-in comes here (the relay's 401, src/app/local-engine.ts `reaskLocalEngine`): an engine that is
 * restarting or unreachable never does. Then:
 *  - one tab asks at a time (Web Locks), and a renewal any tab got in the last `freshMs` answers yes without asking
 *    (the hub's cookie is shared by every tab);
 *  - a refusal (or no answer) waits before the next automatic ask: exponential from `baseMs` up to `maxMs`, with
 *    jitter, and never less than the hub's `retryAfterMs`; the wait is shared, so another tab does not ask meanwhile;
 *  - after `giveUpAfter` refusals in a row the automatic asks stop for `quietMs` (the app shows its signed-out screen);
 *    the person's own "Sign in again" (`manual`) still asks, and a new hub sign-in (another CSRF cookie) starts over.
 */

/** What the tabs share (versioned JSON in the hub origin's storage). */
export interface HubRefreshState {
  readonly v: 1;
  /** When a tab last got a renewal (ms since the epoch); null: none recorded. */
  readonly okAt: number | null;
  /** Refusals in a row since the last renewal. */
  readonly refusals: number;
  /** No automatic ask before this (ms since the epoch). */
  readonly nextAt: number;
  /** A fingerprint of the hub's CSRF cookie when this was written: another one means another sign-in. */
  readonly session: string | null;
}

/** The tabs' shared record and their one-at-a-time lock (the browser's, or a test's). */
export interface HubRefreshShared {
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  read(): HubRefreshState | null;
  write(state: HubRefreshState): void;
}

/** The hub page's answer to one ask. */
export interface HubRefreshAnswer {
  readonly ok: boolean;
  /** The hub's own "not before" (its limiter's Retry-After), when it said one. */
  readonly retryAfterMs?: number;
}

export const HUB_REFRESH_POLICY = {
  freshMs: 30_000,
  baseMs: 5_000,
  maxMs: 5 * 60_000,
  giveUpAfter: 4,
  quietMs: 30 * 60_000,
} as const;

export type HubRefreshPolicy = { readonly [K in keyof typeof HUB_REFRESH_POLICY]: number };

/** The wait after the `refusals`-th refusal in a row: half fixed, half jitter, at least the hub's Retry-After. */
export function refusalWaitMs(
  refusals: number,
  retryAfterMs: number | undefined,
  random: number,
  policy: HubRefreshPolicy = HUB_REFRESH_POLICY,
): number {
  const backoff =
    refusals >= policy.giveUpAfter ? policy.quietMs : Math.min(policy.maxMs, policy.baseMs * 2 ** (refusals - 1));
  const jittered = backoff / 2 + (backoff / 2) * Math.min(1, Math.max(0, random));
  return Math.max(Math.round(jittered), retryAfterMs ?? 0);
}

/** A short, non-reversible fingerprint of the CSRF cookie (FNV-1a): enough to tell one sign-in from the next. */
export function sessionFingerprint(csrf: string | null): string | null {
  if (csrf === null) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < csrf.length; i += 1) {
    hash ^= csrf.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function parseRefreshState(value: unknown): HubRefreshState | null {
  if (typeof value !== 'object' || value === null) return null;
  const s = value as Record<string, unknown>;
  const okAt = s['okAt'];
  const session = s['session'];
  if (
    s['v'] !== 1 ||
    !(okAt === null || typeof okAt === 'number') ||
    typeof s['refusals'] !== 'number' ||
    typeof s['nextAt'] !== 'number' ||
    !(session === null || typeof session === 'string')
  )
    return null;
  return { v: 1, okAt, refusals: s['refusals'], nextAt: s['nextAt'], session };
}

export interface HubRefreshGovernor {
  /** Asks the hub (or not, per the rules above); true when the sign-in is renewed. */
  refresh(options?: { readonly manual?: boolean }): Promise<boolean>;
}

export function createHubRefreshGovernor(deps: {
  /** Asks the hub's page once (`manual`: the person asked, which the page lets past its own backoff). */
  readonly ask: (manual: boolean) => Promise<HubRefreshAnswer>;
  readonly shared: HubRefreshShared;
  /** The hub's CSRF cookie now (a new one is a new sign-in). */
  readonly csrf: () => string | null;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly policy?: HubRefreshPolicy;
}): HubRefreshGovernor {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const policy = deps.policy ?? HUB_REFRESH_POLICY;
  let inFlight: Promise<boolean> | undefined;
  // This tab's own copy: the backoff holds even where the storage refuses (private mode, quota).
  let own: HubRefreshState | null = null;
  const write = (state: HubRefreshState): void => {
    own = state;
    deps.shared.write(state);
  };

  const decide = async (manual: boolean): Promise<boolean> => {
    const session = sessionFingerprint(deps.csrf());
    const stored = deps.shared.read() ?? own;
    // Another sign-in since the refusals were counted: they were about the old one.
    const state = stored !== null && stored.session === session ? stored : null;
    const at = now();
    if (state !== null && state.okAt !== null && at - state.okAt < policy.freshMs) return true;
    if (!manual && state !== null && at < state.nextAt) return false;
    const answer = await deps.ask(manual).catch((): HubRefreshAnswer => ({ ok: false }));
    if (answer.ok) {
      write({ v: 1, okAt: now(), refusals: 0, nextAt: 0, session });
      return true;
    }
    const refusals = (state?.refusals ?? 0) + 1;
    write({
      v: 1,
      okAt: state?.okAt ?? null,
      refusals,
      nextAt: now() + refusalWaitMs(refusals, answer.retryAfterMs, random(), policy),
      session,
    });
    return false;
  };

  return {
    refresh: (options = {}) => {
      // One question per tab at a time; every request refused meanwhile waits for the same answer.
      inFlight ??= deps.shared
        .exclusive(() => decide(options.manual === true))
        .finally(() => {
          inFlight = undefined;
        });
      return inFlight;
    },
  };
}

/** The lock's name and the record's key on the hub's origin (its storage is shared with AutoHUB's own pages). */
export const HUB_REFRESH_LOCK = 'cuck.hub.v1.session-refresh';

/** The browser's: Web Locks (every engine on the WebKit floor has them) and the origin's local storage. */
export function browserRefreshShared(win: Window, key: string): HubRefreshShared {
  const locks = (win.navigator as Partial<Navigator>).locks;
  return {
    exclusive: (task) => (locks === undefined ? task() : locks.request(HUB_REFRESH_LOCK, task)),
    read: () => {
      try {
        const raw = win.localStorage.getItem(key);
        return raw === null ? null : parseRefreshState(JSON.parse(raw));
      } catch {
        return null;
      }
    },
    write: (state) => {
      try {
        win.localStorage.setItem(key, JSON.stringify(state));
      } catch {
        // Storage refused (private mode, quota): this tab still keeps its own single flight.
      }
    },
  };
}
