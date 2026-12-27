/** The intro's start policy (src/app/intro/policy.ts) and where it remembers it was seen (seen.ts). */
import { afterEach, describe, expect, it } from 'vitest';
import { isDeepLink, shouldPlayIntro, type IntroStart } from '../../../src/app/intro/policy.ts';
import { introSeen, markIntroSeen } from '../../../src/app/intro/seen.ts';

const HOME = '/chat';

const start = (overrides: Partial<IntroStart>): IntroStart => ({
  mode: 'first-launch',
  onDeepLinks: false,
  pathname: '/',
  search: '',
  homePath: HOME,
  seen: false,
  devSurfaces: false,
  ...overrides,
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('intro policy', () => {
  it('reads the root and the home tab as plain starts, anything else as a deep link', () => {
    expect(isDeepLink('/', '', HOME)).toBe(false);
    expect(isDeepLink('/chat', '', HOME)).toBe(false);
    expect(isDeepLink('/chat/', '?intro', HOME)).toBe(false);
    expect(isDeepLink('/chat/c-42', '', HOME)).toBe(true);
    expect(isDeepLink('/', '?settings', HOME)).toBe(true);
  });

  it('plays on a plain start not seen yet, in either mode', () => {
    expect(shouldPlayIntro(start({}))).toBe(true);
    expect(shouldPlayIntro(start({ mode: 'every-launch' }))).toBe(true);
  });

  it('never plays when off or already seen', () => {
    expect(shouldPlayIntro(start({ mode: 'off' }))).toBe(false);
    expect(shouldPlayIntro(start({ seen: true }))).toBe(false);
  });

  it('leaves deep links alone unless configured', () => {
    expect(shouldPlayIntro(start({ pathname: '/chat/c-42' }))).toBe(false);
    expect(shouldPlayIntro(start({ pathname: '/chat/c-42', onDeepLinks: true }))).toBe(true);
  });

  it('plays in dev and e2e builds only with ?intro, and then always', () => {
    expect(shouldPlayIntro(start({ devSurfaces: true }))).toBe(false);
    expect(shouldPlayIntro(start({ devSurfaces: true, search: '?intro', seen: true }))).toBe(true);
    expect(shouldPlayIntro(start({ devSurfaces: true, search: '?intro', mode: 'off' }))).toBe(false);
  });

  it('remembers a first launch on the device and an every-launch intro for the session only', () => {
    expect(introSeen('first-launch')).toBe(false);
    markIntroSeen('first-launch');
    expect(introSeen('first-launch')).toBe(true);
    expect(introSeen('every-launch')).toBe(false);
    markIntroSeen('every-launch');
    expect(introSeen('every-launch')).toBe(true);
    expect(sessionStorage.length).toBe(1);
    expect(introSeen('off')).toBe(true);
  });
});
