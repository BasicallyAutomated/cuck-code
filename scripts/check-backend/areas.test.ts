import { describe, expect, it } from 'vitest';
import { AREAS, endpointsOfAreas } from './areas.ts';

describe('check:backend areas', () => {
  it('derives one area per contract fragment', () => {
    // The session and first-run onboarding (accounts phase 1; owner approved this expectation's change 2026-12-02).
    expect(AREAS.get('auth')).toEqual([
      'getSession',
      'getOnboarding',
      'completeOnboarding',
      'getHubWelcome',
      'completeHubWelcome',
    ]);
    expect(AREAS.get('audit')).toContain('listAuditEvents');
    expect(AREAS.get('lifecycle')).toEqual(['getServiceStatus']);
  });

  it('selects the endpoints of several areas and names an unknown one', () => {
    const endpoints = endpointsOfAreas(['auth', 'audit']);
    expect(endpoints.has('getSession')).toBe(true);
    expect(endpoints.has('verifyAuditLog')).toBe(true);
    expect(endpoints.has('listConversations')).toBe(false);
    expect(() => endpointsOfAreas(['nope'])).toThrow(/unknown area 'nope'/);
  });
});
