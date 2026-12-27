/**
 * Real-user Web Vitals (src/app/metrics, capability `metrics.webVitals`): when each metric is final and what it
 * is, against a fake PerformanceObserver; the log sink; and the off state (nothing loaded, nothing observed).
 */
import { describe, expect, it, vi } from 'vitest';
import { logWebVital, startWebVitals } from '../../../src/app/metrics/start.ts';
import { observeWebVitals, rate, type VitalsEnvironment, type WebVital } from '../../../src/app/metrics/web-vitals.ts';

type Callback = (list: { getEntries(): PerformanceEntry[] }) => void;

function fakeEnvironment(
  supportedEntryTypes: readonly string[] = ['largest-contentful-paint', 'layout-shift', 'event', 'first-input'],
) {
  const observers = new Map<string, Callback>();
  const listeners = new Map<string, Set<() => void>>();
  let visibility: DocumentVisibilityState = 'visible';
  class FakeObserver {
    static readonly supportedEntryTypes = supportedEntryTypes;
    readonly #callback: Callback;
    constructor(callback: Callback) {
      this.#callback = callback;
    }
    observe({ type }: { type: string }): void {
      observers.set(type, this.#callback);
    }
    disconnect(): void {
      for (const [type, callback] of observers) if (callback === this.#callback) observers.delete(type);
    }
  }
  const env: VitalsEnvironment = {
    PerformanceObserver: FakeObserver,
    navigationEntry: () =>
      ({ responseStart: 320, activationStart: 20 }) as unknown as PerformanceEntry & { responseStart: number },
    visibilityState: () => visibility,
    addEventListener: (type, listener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    env,
    entries: (type: string, list: readonly Partial<PerformanceEntry & Record<string, unknown>>[]): void => {
      observers.get(type)?.({ getEntries: () => list as unknown as PerformanceEntry[] });
    },
    fire: (type: string): void => {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    hide: (): void => {
      visibility = 'hidden';
      for (const listener of [...(listeners.get('visibilitychange') ?? [])]) listener();
    },
    show: (): void => {
      visibility = 'visible';
    },
    observing: () => [...observers.keys()],
    listening: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

function start(supported?: readonly string[]) {
  const fake = fakeEnvironment(supported);
  const reported: WebVital[] = [];
  const stop = observeWebVitals((vital) => reported.push(vital), fake.env);
  return { ...fake, reported, stop };
}

describe('observeWebVitals', () => {
  it('reports TTFB at once: responseStart after the activation', () => {
    const { reported } = start();
    expect(reported).toEqual([{ name: 'TTFB', value: 300, rating: 'good' }]);
  });

  it('LCP: the last candidate, final at the first input, reported once', () => {
    const { reported, entries, fire, hide } = start();
    entries('largest-contentful-paint', [{ startTime: 900 }, { startTime: 1_740.4 }]);
    fire('pointerdown');
    entries('largest-contentful-paint', [{ startTime: 5_000 }]);
    hide();
    expect(reported.filter((vital) => vital.name === 'LCP')).toEqual([{ name: 'LCP', value: 1_740, rating: 'good' }]);
  });

  it('LCP: final when the page is hidden first', () => {
    const { reported, entries, hide } = start();
    entries('largest-contentful-paint', [{ startTime: 4_200 }]);
    hide();
    expect(reported.find((vital) => vital.name === 'LCP')).toEqual({ name: 'LCP', value: 4_200, rating: 'poor' });
  });

  it('CLS: the largest session window, input-driven shifts left out, re-reported only when it grew', () => {
    const { reported, entries, hide, show } = start();
    entries('layout-shift', [
      { startTime: 100, value: 0.05, hadRecentInput: false },
      { startTime: 600, value: 0.04, hadRecentInput: false },
      { startTime: 700, value: 0.5, hadRecentInput: true },
      // More than a second later: a new window, smaller than the first.
      { startTime: 3_000, value: 0.02, hadRecentInput: false },
    ]);
    hide();
    show();
    hide();
    expect(reported.filter((vital) => vital.name === 'CLS')).toEqual([{ name: 'CLS', value: 0.09, rating: 'good' }]);
    entries('layout-shift', [{ startTime: 3_200, value: 0.2, hadRecentInput: false }]);
    show();
    hide();
    expect(reported.filter((vital) => vital.name === 'CLS').at(-1)).toEqual({
      name: 'CLS',
      value: 0.22,
      rating: 'needs-improvement',
    });
  });

  it('INP: the slowest interaction (its longest event), on hide', () => {
    const { reported, entries, hide } = start();
    entries('event', [
      { interactionId: 1, duration: 48 },
      { interactionId: 1, duration: 120 },
      { interactionId: 2, duration: 240 },
      // Not an interaction (no id): ignored.
      { interactionId: 0, duration: 900 },
    ]);
    hide();
    expect(reported.find((vital) => vital.name === 'INP')).toEqual({
      name: 'INP',
      value: 240,
      rating: 'needs-improvement',
    });
  });

  it('INP: one outlier per 50 interactions is skipped (98th percentile)', () => {
    const { reported, entries, hide } = start();
    entries(
      'event',
      Array.from({ length: 60 }, (_, index) => ({ interactionId: index + 1, duration: index === 0 ? 2_000 : 100 })),
    );
    hide();
    expect(reported.find((vital) => vital.name === 'INP')?.value).toBe(100);
  });

  it('reports nothing an engine cannot measure, and pagehide flushes like hiding', () => {
    const { reported, fire, observing } = start([]);
    expect(observing()).toEqual([]);
    fire('pagehide');
    expect(reported.map((vital) => vital.name)).toEqual(['TTFB']);
  });

  it('stop disconnects every observer and listener', () => {
    const { stop, observing, listening } = start();
    expect(observing().length).toBeGreaterThan(0);
    stop();
    expect(observing()).toEqual([]);
    expect(listening()).toBe(0);
  });
});

describe('ratings', () => {
  it('follow the web.dev thresholds', () => {
    expect(rate('LCP', 2_500)).toBe('good');
    expect(rate('LCP', 2_501)).toBe('needs-improvement');
    expect(rate('INP', 501)).toBe('poor');
    expect(rate('CLS', 0.25)).toBe('needs-improvement');
    expect(rate('TTFB', 1_801)).toBe('poor');
  });
});

describe('startWebVitals', () => {
  it('off: observes nothing and loads nothing', async () => {
    const report = vi.fn();
    await expect(startWebVitals(report, false)).resolves.toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it('the default sink is one content-free log line per metric', () => {
    const log = vi.fn();
    logWebVital({ log })({ name: 'LCP', value: 1_234, rating: 'good' });
    expect(log).toHaveBeenCalledExactlyOnceWith('info', 'web-vital', { name: 'LCP', value: 1_234, rating: 'good' });
  });
});
