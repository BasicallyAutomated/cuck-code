/** Analytics (capability `analytics.events` on): nothing before consent, the sink after, a reset on withdrawal. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { analyticsConsent, setAnalyticsConsent } from '../../../src/app/analytics/consent.ts';
import {
  logSink,
  recentAnalyticsEvents,
  resetAnalyticsSink,
  setAnalyticsSink,
  track,
  type AnalyticsSink,
} from '../../../src/app/analytics/track.ts';
import { storageGet, storageRemove } from '../../../src/lib/storage.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    analytics: { events: true },
  }),
);

const detach: (() => void)[] = [];
afterEach(() => {
  for (const off of detach.splice(0)) off();
  storageRemove(STORAGE_KEYS.analyticsConsent);
  analyticsConsent.reset();
});

function spySink(): AnalyticsSink & {
  readonly send: ReturnType<typeof vi.fn>;
  readonly reset: ReturnType<typeof vi.fn>;
} {
  const sink = { send: vi.fn(), reset: vi.fn() };
  detach.push(setAnalyticsSink(sink));
  return sink;
}

describe('track()', () => {
  it('records nothing until the user consents (and keeps nothing for later)', () => {
    const sink = spySink();
    expect(analyticsConsent.get()).toBe('unknown');
    track('page_viewed', { page: 'chat' });
    setAnalyticsConsent('denied');
    track('page_viewed', { page: 'chat' });
    expect(sink.send).not.toHaveBeenCalled();
  });

  it('after consent: the event and its properties reach the sink; the answer is stored', () => {
    const sink = spySink();
    setAnalyticsConsent('granted');
    expect(storageGet(STORAGE_KEYS.analyticsConsent)).toBe('granted');
    track('plan_change_started', { plan: 'plan-plus', interval: 'year' });
    expect(sink.send).toHaveBeenCalledWith('plan_change_started', { plan: 'plan-plus', interval: 'year' });
    expect(recentAnalyticsEvents()[0]?.event).toBe('plan_change_started');
    resetAnalyticsSink();
    expect(sink.reset).toHaveBeenCalledOnce();
  });

  it('the default sink is one content-free platform log line', () => {
    const log = vi.fn();
    logSink({ log }).send('limit_shown', { meter: 'messages', level: 'reached' });
    expect(log).toHaveBeenCalledWith('info', 'analytics', { name: 'limit_shown', meter: 'messages', level: 'reached' });
  });
});
