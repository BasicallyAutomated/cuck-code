/**
 * The e2e clock: every test runs at the same wall-clock moment in the same time zone, whatever the machine's clock
 * and zone say. DOM-free and NodeNext-safe on purpose (playwright.config.ts imports it).
 *
 * Why: the app buckets by the local day ("today" shows a time, older mail a date; snooze offers "later today" before
 * the evening; a new event starts at the next hour), and the mock worlds are generated around the backend's "now"
 * (mail, calendar, finance, projects, moderation). On the real clock a spec could pass at 13:00 and fail at 04:30,
 * or pass in Chicago and fail in a buyer's UTC CI.
 *
 * How (both halves are needed; neither touches timers, `performance.now()` or animation frames):
 *  - the zone: Playwright's `timezoneId` (playwright.config.ts `use`), which Chromium, Firefox and WebKit apply to
 *    the page and its workers;
 *  - the moment: ./fixtures.ts adds `installPageClock` as a context init script, so `Date.now()` and `new Date()` in
 *    every page and frame read E2E_CLOCK.startMs plus the real time elapsed since the test's context was created:
 *    time FLOWS from the pinned start (undo windows, scheduled sends and toasts still elapse), it is just shifted.
 *    Init scripts do not reach workers, so the app's api.worker keeps its mock backend's clock in step with the
 *    page that spawned it (`ApiWorkerInit.pageClockMs`, src/api/worker/api.worker.ts): the mock's "now" is the
 *    page's "now".
 *
 * The start is MOCK_EPOCH_MS (src/mocks/chat.mock.ts, "now in the mock universe"; tests/node/e2e-clock.test.ts keeps
 * them equal), Wednesday 2026-09-30 15:00 UTC: mid-afternoon, nine hours from either day boundary and mid-week, so a
 * test that takes minutes never crosses a day, and the static mock data (dated relative to the epoch) reads as recent.
 * The zone is UTC, the zone the Playwright image renders the gallery baselines in.
 *
 * Specs read the pinned time through the `clock` fixture (`clock.now()`), never Node's `Date.now()`, and re-pin with
 * `clock.pin(…)` (before the first navigation) when a case needs another moment. Overrides, for proving a spec does
 * not depend on the moment (docs/coding-standards.md › Testing):
 *   E2E_NOW        an ISO instant to start at instead (e.g. 2026-09-30T04:30:00Z), or `real` for the machine's clock
 *   E2E_TIMEZONE   an IANA zone instead of UTC (e.g. Asia/Tokyo), or `system` for the machine's zone
 */

/** MOCK_EPOCH_MS: 2026-09-30T15:00:00Z. */
export const DEFAULT_E2E_START_MS = Date.UTC(2026, 8, 30, 15, 0, 0);
export const DEFAULT_E2E_TIMEZONE = 'UTC';

export interface E2eClock {
  /** Where each test's clock starts (epoch ms), or null to leave the machine's clock alone (`E2E_NOW=real`). */
  readonly startMs: number | null;
  /** The IANA zone pages run in, or null for the machine's zone (`E2E_TIMEZONE=system`). */
  readonly timezoneId: string | null;
}

export function resolveE2eClock(env: NodeJS.ProcessEnv = process.env): E2eClock {
  const now = env['E2E_NOW'] ?? '';
  const zone = env['E2E_TIMEZONE'] ?? '';
  let startMs: number | null = DEFAULT_E2E_START_MS;
  if (now === 'real') startMs = null;
  else if (now !== '') {
    startMs = Date.parse(now);
    if (Number.isNaN(startMs)) throw new Error(`E2E_NOW must be an ISO instant or 'real', got '${now}'`);
  }
  let timezoneId: string | null = DEFAULT_E2E_TIMEZONE;
  if (zone === 'system') timezoneId = null;
  else if (zone !== '') {
    try {
      timezoneId = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
    } catch {
      throw new Error(`E2E_TIMEZONE must be an IANA time zone or 'system', got '${zone}'`);
    }
  }
  return { startMs, timezoneId };
}

export const E2E_CLOCK: E2eClock = resolveE2eClock();

/**
 * Context init script (serialized by Playwright: no references outside its own body). Shifts `Date` by `offsetMs`:
 * `Date.now()`, `new Date()` and `Date()` read the real clock plus the offset; every other form (`new Date(ms)`,
 * `Date.parse`, `Date.UTC`, `instanceof Date`) is the real one. Installed once per document; a later call (a re-pin)
 * only changes the offset.
 */
export function installPageClock(offsetMs: number): void {
  // The offset lives on the global, so a re-pin reaches the installed `Date`.
  const key = '__e2eClockOffsetMs';
  const store = globalThis as unknown as Record<string, number | undefined>;
  const installed = typeof store[key] === 'number';
  store[key] = offsetMs;
  if (installed) return;
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  const now = (): number => realNow() + (store[key] ?? 0);
  const PinnedDate = new Proxy(RealDate, {
    construct: (target, args: unknown[], newTarget: unknown) =>
      Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget as typeof RealDate) as object,
    apply: () => new RealDate(now()).toString(),
  });
  Object.defineProperty(RealDate, 'now', { value: now, configurable: true, writable: true });
  globalThis.Date = PinnedDate;
}

/** The page clock's offset that makes "now" read `atMs` (computed on the runner, whose clock the browser shares). */
export const offsetTo = (atMs: number): number => atMs - Date.now();

/**
 * `atMs` moved to `hour`:00 of the same calendar day in `timeZone` (null: the runner's zone). For cases that need a
 * moment of the pinned day, e.g. a morning, whatever E2E_NOW says.
 */
export function atHourOfDay(atMs: number, hour: number, timeZone: string | null): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(timeZone === null ? {} : { timeZone }),
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(atMs));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const sinceMidnight = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000 + (atMs % 1000);
  // A zone that changes its offset that day would be off by the change: the pinned days have none.
  return atMs - sinceMidnight + hour * 3_600_000;
}
