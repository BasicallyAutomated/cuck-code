/**
 * PersonalizeController (src/theme/personalize-controller.ts): stored choices become root attributes, "System"
 * follows the OS live, another tab's change applies, the reading font loads once when chosen, and a switched-off
 * part ignores what is stored.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { createPersonalizeController, type PersonalizeControllerOptions } from '../../../src/theme/index.ts';
import { createFakePlatform, createMemoryStorage } from '../shell/harness.tsx';

const THEMES = [
  { id: 'default', bg: { light: '#eeeeee', dark: '#111111' } },
  { id: 'dusk', bg: { light: '#f4e7db', dark: '#231925' } },
];

/** matchMedia over a settable OS state, with change listeners. */
function fakeOs(initial: { reduce?: boolean; more?: boolean } = {}) {
  const state = { reduce: initial.reduce ?? false, more: initial.more ?? false };
  const listeners = new Set<() => void>();
  const matchMedia = (query: string) =>
    ({
      media: query,
      get matches() {
        return query.includes('reduced-motion') ? state.reduce : state.more;
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }) as unknown as MediaQueryList;
  const set = (next: Partial<typeof state>) => {
    Object.assign(state, next);
    for (const listener of [...listeners]) listener();
  };
  return { matchMedia, set };
}

const ALL_ON = { accessibility: true, readingFont: true, themes: true };

function setup(stored: unknown, options: Partial<PersonalizeControllerOptions> = {}, os = fakeOs()) {
  const root = document.createElement('html');
  const storage = createMemoryStorage(
    stored === undefined ? {} : { [STORAGE_KEYS.personalize]: JSON.stringify(stored) },
  );
  const loadReadingFont = vi.fn(() => Promise.resolve());
  const controller = createPersonalizeController({
    platform: createFakePlatform({}, storage),
    themes: THEMES,
    loadReadingFont,
    root,
    events: null,
    matchMedia: os.matchMedia,
    switches: ALL_ON,
    now: () => '2026-10-17T10:00:00.000Z',
    ...options,
  });
  const stop = controller.start();
  return { controller, root, storage, loadReadingFont, os, stop };
}

const attrs = (root: HTMLElement) =>
  Object.fromEntries([...root.attributes].map((attribute) => [attribute.name, attribute.value]));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PersonalizeController', () => {
  it('applies the stored choices as root attributes and loads the reading font once', async () => {
    const { root, loadReadingFont } = setup({
      theme: 'dusk',
      contrast: 'more',
      textSize: 'largest',
      font: 'reading',
      underlineLinks: true,
      focusEmphasis: true,
    });
    expect(attrs(root)).toEqual({
      'data-reduced-motion': 'false',
      'data-high-contrast': 'true',
      'data-text-size': 'largest',
      'data-font': 'reading',
      'data-underline-links': 'true',
      'data-focus-emphasis': 'true',
      'data-brand-theme': 'dusk',
    });
    await Promise.resolve();
    expect(loadReadingFont).toHaveBeenCalledOnce();
  });

  it('stores a change with its stamp, applies it, and tells the sync only about the person’s own changes', () => {
    const { controller, root, storage } = setup(undefined);
    const onUser = vi.fn();
    controller.onUserChange(onUser);
    controller.set({ textSize: 'large', motion: 'reduce' });
    expect(root.getAttribute('data-text-size')).toBe('large');
    expect(root.getAttribute('data-reduced-motion')).toBe('true');
    expect(JSON.parse(storage.get(STORAGE_KEYS.personalize) ?? '{}')).toMatchObject({
      textSize: 'large',
      changedAt: '2026-10-17T10:00:00.000Z',
    });
    expect(onUser).toHaveBeenCalledOnce();
    controller.set({ textSize: 'default' }, 'remote');
    expect(root.hasAttribute('data-text-size')).toBe(false);
    expect(controller.changedAt()).toBeNull();
    expect(onUser).toHaveBeenCalledOnce();
  });

  it('follows the OS while a choice is "System", and keeps an explicit one', () => {
    const { controller, root, os } = setup(undefined, {}, fakeOs({ reduce: true }));
    expect(root.getAttribute('data-reduced-motion')).toBe('true');
    expect(controller.osSignals()).toEqual({ reducedMotion: true, moreContrast: false });
    os.set({ reduce: false, more: true });
    expect(root.getAttribute('data-reduced-motion')).toBe('false');
    expect(root.getAttribute('data-high-contrast')).toBe('true');
    controller.set({ motion: 'reduce', contrast: 'standard' });
    os.set({ reduce: false, more: true });
    expect(root.getAttribute('data-reduced-motion')).toBe('true');
    expect(root.getAttribute('data-high-contrast')).toBe('false');
  });

  it('falls back to the defaults for unknown values and themes', () => {
    const { controller, root } = setup({ theme: 'neon', textSize: 'huge', motion: 'sideways' });
    expect(controller.get()).toMatchObject({ theme: 'default', textSize: 'default', motion: 'system' });
    expect(root.hasAttribute('data-brand-theme')).toBe(false);
  });

  it('page colours follow the chosen theme', () => {
    const { controller } = setup({ theme: 'dusk' });
    expect(controller.pageColors()).toEqual(THEMES[1]?.bg);
  });

  it('ignores stored choices a build does not offer (switches off), but still resolves motion from the OS', () => {
    const { controller, root } = setup(
      { theme: 'dusk', contrast: 'more', textSize: 'largest', font: 'reading', motion: 'reduce' },
      { switches: { accessibility: false, readingFont: false, themes: false } },
      fakeOs({ reduce: false }),
    );
    expect(controller.themes.map((theme) => theme.id)).toEqual(['default']);
    expect(attrs(root)).toEqual({ 'data-reduced-motion': 'false' });
  });
});
