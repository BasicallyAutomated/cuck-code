/**
 * Hub API 2.5 (`crewWorkers`): parent by request on the crew's card. No new op or frame: the capability says the app
 * fills a node's `worker` and the list's `workerSpend`, so an absent field reads as an older app.
 */
import { describe, expect, it } from 'vitest';
import { APP_LINK_API_VERSION, APP_LINK_CAPABILITIES, agreedCapabilities, appLinkCompatibility } from './index.ts';

describe('hub API 2.5: parent by request on the crew card', () => {
  it('is in 2.5 (2.6 added after it), and a 2.4 peer agrees none of it', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.indexOf('hubCredentials')).toBe(APP_LINK_CAPABILITIES.indexOf('crewWorkers') + 1);
    expect(APP_LINK_CAPABILITIES.indexOf('crewWorkers')).toBe(APP_LINK_CAPABILITIES.indexOf('hubWorkerTunnel') + 1);
    const twoFour = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'crewWorkers');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoFour)).not.toContain('crewWorkers');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, APP_LINK_CAPABILITIES)).toContain('crewWorkers');
  });

  it('still links a 2.4 hub (minors only add)', () => {
    expect(appLinkCompatibility('2.4')).toEqual({ ok: true });
  });
});
