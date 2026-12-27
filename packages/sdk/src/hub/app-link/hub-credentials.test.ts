/**
 * Hub API 2.6 (`hubCredentials`): the list carries names, kinds and masks only; a reveal's fields are bounded and
 * named; a 2.5 peer agrees none of it. Fake values only.
 */
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  agreedCapabilities,
  parseHubCredentialReveal,
  parseHubCredentialsList,
} from './index.ts';

describe('hub API 2.6: credentials by name', () => {
  it('arrived in 2.6, after crewWorkers, and a 2.5 peer agrees none of it', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.indexOf('hubCredentials')).toBe(APP_LINK_CAPABILITIES.indexOf('crewWorkers') + 1);
    const twoFive = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'hubCredentials');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoFive)).not.toContain('hubCredentials');
  });

  it('a list keeps what it can read and drops the rest', () => {
    const answer = parseHubCredentialsList({
      credentials: [
        { credentialId: 'c1', name: 'MAPS_KEY', type: 'api_key', description: 'maps', mask: 'k9Qz' },
        { credentialId: 'c2', name: 'lower', type: 'api_key' },
        { credentialId: 'c3', name: 'CC_OWN', type: 'api_key' },
        { credentialId: 'c4', name: 'OK_NAME', type: 'rocket' },
      ],
    });
    expect(answer?.credentials).toEqual([
      { credentialId: 'c1', name: 'MAPS_KEY', type: 'api_key', description: 'maps', mask: 'k9Qz' },
    ]);
    expect(parseHubCredentialsList({})).toBeNull();
  });

  it('a reveal is bounded: named fields, string values, not too many', () => {
    expect(
      parseHubCredentialReveal({
        state: 'ok',
        credentialId: 'c1',
        type: 'login',
        fields: { password: 'fake-pw-123456', username: 'u' },
      }),
    ).toEqual({
      state: 'ok',
      credentialId: 'c1',
      type: 'login',
      fields: { password: 'fake-pw-123456', username: 'u' },
    });
    expect(
      parseHubCredentialReveal({ state: 'ok', credentialId: 'c1', type: 'login', fields: { 'bad key': 'x' } }),
    ).toBeNull();
    expect(
      parseHubCredentialReveal({ state: 'ok', credentialId: 'c1', type: 'api_key', fields: { value: 7 } }),
    ).toBeNull();
    expect(parseHubCredentialReveal({ state: 'ok', credentialId: 'c1', type: 'api_key', fields: {} })).toBeNull();
    expect(parseHubCredentialReveal({ state: 'not-shared', credentialId: 'c1', message: 'gone' })).toEqual({
      state: 'not-shared',
      credentialId: 'c1',
      message: 'gone',
    });
  });
});
