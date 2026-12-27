/**
 * `mascot.introOnDeepLinks` on (default off), in a production build (`__DEV_SURFACES__` false), on a first launch:
 * the intro also plays when the app starts on a link to something other than the home tab. The rule itself (and
 * the off state, where such a start shows its content at once): intro-policy.test.ts.
 */
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppIntro } from '../../../src/app/intro/use-app-intro.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    mascot: { intro: 'first-launch', introOnDeepLinks: true },
  }),
);

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('mascot.introOnDeepLinks on', () => {
  it('plays the intro on a first launch that starts on a deep link', () => {
    vi.stubGlobal('__DEV_SURFACES__', false);
    window.history.replaceState(null, '', '/files?file=file-desk-lamp');
    const { result } = renderHook(() => useAppIntro());
    expect(result.current.play).toBe(true);
  });

  it('dev and e2e builds still play it only when asked (`?intro`)', () => {
    vi.stubGlobal('__DEV_SURFACES__', true);
    window.history.replaceState(null, '', '/files?file=file-desk-lamp');
    expect(renderHook(() => useAppIntro()).result.current.play).toBe(false);
  });
});
