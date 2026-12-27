import { afterEach, describe, expect, it, vi } from 'vitest';
import { toHexColor, watchColorScheme } from './resolved-tokens.ts';

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

describe('toHexColor', () => {
  it('converts computed rgb() and rgba() colours to hex', () => {
    expect(toHexColor('rgb(255, 0, 128)')).toBe('#ff0080');
    expect(toHexColor('rgba(0, 0, 0, 0.5)')).toBe('#00000080');
    expect(toHexColor('rgb(16 32 48 / 25%)')).toBe('#10203040');
    expect(toHexColor('rgba(1, 2, 3, 1)')).toBe('#010203');
  });

  it('returns what it cannot convert unchanged where there is no canvas (jsdom)', () => {
    // jsdom's getContext only logs "not implemented"; answer null quietly, as it effectively does.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(toHexColor('oklch(0.6 0.1 250)')).toBe('oklch(0.6 0.1 250)');
  });
});

describe('watchColorScheme', () => {
  it('calls back when <html> data-theme changes, and stops after unsubscribing', async () => {
    const onChange = vi.fn();
    const stop = watchColorScheme(onChange);
    document.documentElement.setAttribute('data-theme', 'dark');
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    document.documentElement.setAttribute('data-theme', 'light');
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('listens to the scheme, contrast and forced-colour media queries', () => {
    const listeners: string[] = [];
    const matchMedia = vi.fn((query: string) => ({
      addEventListener: () => listeners.push(query),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    const stop = watchColorScheme(() => undefined);
    expect(listeners).toEqual(['(prefers-color-scheme: dark)', '(prefers-contrast: more)', '(forced-colors: active)']);
    stop();
    vi.unstubAllGlobals();
  });
});
