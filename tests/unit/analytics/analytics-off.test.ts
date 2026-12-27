/** `analytics.events` off: track() does nothing, even with consent granted. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { analyticsConsent, setAnalyticsConsent } from '../../../src/app/analytics/consent.ts';
import { setAnalyticsSink, track } from '../../../src/app/analytics/track.ts';
import { storageRemove } from '../../../src/lib/storage.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { analytics: { events: false } }),
);

afterEach(() => {
  storageRemove(STORAGE_KEYS.analyticsConsent);
  analyticsConsent.reset();
});

describe('analytics switched off', () => {
  it('records nothing, consent or not', () => {
    const send = vi.fn();
    const off = setAnalyticsSink({ send });
    setAnalyticsConsent('granted');
    track('page_viewed', { page: 'chat' });
    off();
    expect(send).not.toHaveBeenCalled();
  });
});
