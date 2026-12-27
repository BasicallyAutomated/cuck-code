/**
 * Core Web Vitals of real sessions (capability `metrics.webVitals`), from the browser's own PerformanceObserver
 * entries — no dependency and no third-party beacon (the `web-vitals` package does the same in ~2 kB more):
 *
 *  - TTFB: the navigation's `responseStart` (after any prerender activation), once.
 *  - LCP: the last `largest-contentful-paint` candidate, final at the first input (key or press) or when the
 *    page is hidden, whichever comes first; reported once.
 *  - CLS: layout shifts without recent input, in session windows (gaps under 1 s, at most 5 s); the largest
 *    window. Reported when the page is hidden (again later only if it grew).
 *  - INP: the slowest interaction (event timing entries grouped by `interactionId`), skipping one per 50
 *    interactions (the 98th percentile). Reported when the page is hidden, if there was one.
 *
 * An engine without an entry type reports nothing for that metric (Safari has no LCP, INP or CLS; Firefox no
 * CLS). Values are rounded: milliseconds, CLS to three decimals. Ratings use web.dev's thresholds.
 */

export type WebVitalName = 'TTFB' | 'LCP' | 'CLS' | 'INP';
export type WebVitalRating = 'good' | 'needs-improvement' | 'poor';

export interface WebVital {
  readonly name: WebVitalName;
  readonly value: number;
  readonly rating: WebVitalRating;
}

/** [good up to, needs improvement up to]; above is poor (web.dev). */
export const VITAL_THRESHOLDS: Readonly<Record<WebVitalName, readonly [number, number]>> = {
  TTFB: [800, 1800],
  LCP: [2500, 4000],
  CLS: [0.1, 0.25],
  INP: [200, 500],
};

export function rate(name: WebVitalName, value: number): WebVitalRating {
  const [good, poor] = VITAL_THRESHOLDS[name];
  return value <= good ? 'good' : value <= poor ? 'needs-improvement' : 'poor';
}

/** The browser APIs the observers use (injectable: tests pass fakes). */
export interface VitalsEnvironment {
  readonly PerformanceObserver?:
    | {
        new (callback: (list: { getEntries(): PerformanceEntry[] }) => void): {
          observe(options: { type: string; buffered?: boolean; durationThreshold?: number }): void;
          disconnect(): void;
        };
        readonly supportedEntryTypes?: readonly string[];
      }
    | undefined;
  readonly navigationEntry: () =>
    (PerformanceEntry & { readonly responseStart?: number; readonly activationStart?: number }) | undefined;
  readonly visibilityState: () => DocumentVisibilityState;
  readonly addEventListener: (type: string, listener: () => void, options?: AddEventListenerOptions) => void;
  readonly removeEventListener: (type: string, listener: () => void, options?: EventListenerOptions) => void;
}

function browserEnvironment(): VitalsEnvironment {
  return {
    PerformanceObserver: typeof PerformanceObserver === 'function' ? PerformanceObserver : undefined,
    navigationEntry: () => performance.getEntriesByType('navigation')[0],
    visibilityState: () => document.visibilityState,
    addEventListener: (type, listener, options) => {
      (type === 'visibilitychange' ? document : window).addEventListener(type, listener, options);
    },
    removeEventListener: (type, listener, options) => {
      (type === 'visibilitychange' ? document : window).removeEventListener(type, listener, options);
    },
  };
}

interface LayoutShiftEntry extends PerformanceEntry {
  readonly value: number;
  readonly hadRecentInput: boolean;
}

interface EventTimingEntry extends PerformanceEntry {
  readonly interactionId?: number;
}

const round = (name: WebVitalName, value: number): number =>
  name === 'CLS' ? Math.round(value * 1000) / 1000 : Math.round(value);

/** Interactions kept for INP: the longest ones (enough for the 98th percentile of a long session). */
const INP_CANDIDATES = 10;

/**
 * Starts observing; `report` gets each metric when it is final (see the module note). Returns a function that stops
 * every observer and listener (metrics not reported yet are dropped).
 */
export function observeWebVitals(
  report: (vital: WebVital) => void,
  env: VitalsEnvironment = browserEnvironment(),
): () => void {
  const Observer = env.PerformanceObserver;
  const supported = new Set(Observer?.supportedEntryTypes ?? []);
  const stops: (() => void)[] = [];
  const emit = (name: WebVitalName, value: number): void => {
    const rounded = round(name, value);
    report({ name, value: rounded, rating: rate(name, rounded) });
  };
  const observe = (type: string, onEntries: (entries: PerformanceEntry[]) => void, extra = {}): void => {
    if (Observer === undefined || !supported.has(type)) return;
    const observer = new Observer((list) => {
      onEntries(list.getEntries());
    });
    observer.observe({ type, buffered: true, ...extra });
    stops.push(() => {
      observer.disconnect();
    });
  };
  const listen = (type: string, listener: () => void, options?: AddEventListenerOptions): void => {
    env.addEventListener(type, listener, options);
    stops.push(() => {
      env.removeEventListener(type, listener, options);
    });
  };

  // TTFB: known from the start.
  const navigation = env.navigationEntry();
  if (navigation?.responseStart !== undefined && navigation.responseStart > 0) {
    emit('TTFB', Math.max(navigation.responseStart - (navigation.activationStart ?? 0), 0));
  }

  // LCP: the last candidate until the first input or hiding.
  let lcp: number | undefined;
  let lcpDone = false;
  observe('largest-contentful-paint', (entries) => {
    if (lcpDone) return;
    const last = entries.at(-1);
    if (last !== undefined) lcp = last.startTime;
  });
  const finishLcp = (): void => {
    if (lcpDone) return;
    lcpDone = true;
    if (lcp !== undefined) emit('LCP', lcp);
  };
  for (const type of ['keydown', 'pointerdown']) listen(type, finishLcp, { once: true, capture: true });

  // CLS: the largest session window.
  let cls = 0;
  let session = 0;
  let sessionStart = 0;
  let previousShift = 0;
  let reportedCls: number | undefined;
  observe('layout-shift', (entries) => {
    for (const entry of entries as LayoutShiftEntry[]) {
      if (entry.hadRecentInput) continue;
      if (session === 0 || entry.startTime - previousShift > 1000 || entry.startTime - sessionStart > 5000) {
        session = 0;
        sessionStart = entry.startTime;
      }
      session += entry.value;
      previousShift = entry.startTime;
      cls = Math.max(cls, session);
    }
  });

  // INP: per interaction its longest event; the longest interactions kept.
  const interactions = new Map<number, number>();
  let interactionCount = 0;
  const onEvents = (entries: PerformanceEntry[]): void => {
    for (const entry of entries as EventTimingEntry[]) {
      const id = entry.interactionId ?? 0;
      if (id === 0) continue;
      const known = interactions.get(id);
      if (known === undefined) interactionCount += 1;
      if (known === undefined || entry.duration > known) interactions.set(id, entry.duration);
    }
    if (interactions.size > INP_CANDIDATES) {
      const keep = [...interactions].sort((a, b) => b[1] - a[1]).slice(0, INP_CANDIDATES);
      interactions.clear();
      for (const [id, duration] of keep) interactions.set(id, duration);
    }
  };
  observe('event', onEvents, { durationThreshold: 40 });
  observe('first-input', onEvents);
  let reportedInp: number | undefined;

  const flush = (): void => {
    finishLcp();
    if (supported.has('layout-shift') && cls !== reportedCls) {
      reportedCls = cls;
      emit('CLS', cls);
    }
    if (interactions.size > 0) {
      const sorted = [...interactions.values()].sort((a, b) => b - a);
      const inp = sorted[Math.min(sorted.length - 1, Math.floor(interactionCount / 50))] ?? 0;
      if (inp !== reportedInp) {
        reportedInp = inp;
        emit('INP', inp);
      }
    }
  };
  listen(
    'visibilitychange',
    () => {
      if (env.visibilityState() === 'hidden') flush();
    },
    { capture: true },
  );
  // The page may go away without a visibilitychange (some WebKit versions): pagehide as well.
  listen('pagehide', flush);

  return () => {
    for (const stop of stops.splice(0)) stop();
  };
}
