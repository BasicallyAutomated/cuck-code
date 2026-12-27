/** ZoomController (Tauri webview zoom; inert on the web) and the zoom shortcuts' per-target bindings. */
import { describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { createShortcutRegistry, type ShortcutKeyEvent } from '../../../src/lib/keyboard.ts';
import {
  createZoomController,
  DEFAULT_ZOOM,
  registerZoomShortcuts,
  snapZoom,
  ZOOM_LEVELS,
  ZOOM_SHORTCUT_IDS,
} from '../../../src/theme/index.ts';
import { createFakePlatform, createMemoryStorage } from '../shell/harness.tsx';

function key(init: Partial<ShortcutKeyEvent> & { readonly key: string }): ShortcutKeyEvent & { prevented: boolean } {
  const event = {
    type: 'keydown',
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    defaultPrevented: false,
    isComposing: false,
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
    ...init,
  };
  return event;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('snapZoom', () => {
  it('snaps to the nearest step within 80–200%', () => {
    expect(ZOOM_LEVELS[0]).toBe(0.8);
    expect(ZOOM_LEVELS.at(-1)).toBe(2);
    expect(snapZoom(1.12)).toBe(1.1);
    expect(snapZoom(0.1)).toBe(0.8);
    expect(snapZoom(9)).toBe(2);
    expect(snapZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
  });
});

describe('createZoomController', () => {
  it('is unsupported and inert on the web (browser zoom applies)', async () => {
    const platform = createFakePlatform({ kind: 'web' });
    const zoom = createZoomController({ platform });
    expect(zoom.supported).toBe(false);
    await zoom.setZoom(1.5);
    await zoom.zoomIn();
    expect(zoom.getZoom()).toBe(DEFAULT_ZOOM);
    expect(platform.mocks.setZoom).not.toHaveBeenCalled();
    expect(platform.storage.entries.size).toBe(0);
  });

  it('steps through the levels, clamps at the ends, persists and applies natively', async () => {
    const platform = createFakePlatform({ kind: 'tauri', os: 'windows' });
    const zoom = createZoomController({ platform });
    const listener = vi.fn();
    zoom.subscribe(listener);

    await zoom.zoomIn();
    expect(zoom.getZoom()).toBe(1.1);
    expect(platform.mocks.setZoom).toHaveBeenLastCalledWith(1.1);
    expect(JSON.parse(platform.storage.get(STORAGE_KEYS.zoom) ?? 'null')).toEqual({ v: 1, data: 1.1 });

    for (const _ of ZOOM_LEVELS) await zoom.zoomIn();
    expect(zoom.getZoom()).toBe(2);
    for (const _ of [...ZOOM_LEVELS, ...ZOOM_LEVELS]) await zoom.zoomOut();
    expect(zoom.getZoom()).toBe(0.8);
    await zoom.reset();
    expect(zoom.getZoom()).toBe(1);
    // One notification per actual change (1 → 1.1, four steps up to 2, seven down to 0.8, reset);
    // clamped presses at the ends change nothing.
    expect(listener).toHaveBeenCalledTimes(1 + 4 + 7 + 1);
  });

  it('applies a stored level on start (and only a non-default one)', () => {
    const stored = createMemoryStorage({ [STORAGE_KEYS.zoom]: JSON.stringify({ v: 1, data: 1.5 }) });
    const platform = createFakePlatform({ kind: 'tauri', os: 'linux' }, stored);
    const zoom = createZoomController({ platform });
    zoom.start();
    expect(zoom.getZoom()).toBe(1.5);
    expect(platform.mocks.setZoom).toHaveBeenCalledWith(1.5);

    const fresh = createFakePlatform({ kind: 'tauri', os: 'linux' });
    createZoomController({ platform: fresh }).start();
    expect(fresh.mocks.setZoom).not.toHaveBeenCalled();
  });

  it('ignores invalid stored values', () => {
    const stored = createMemoryStorage({ [STORAGE_KEYS.zoom]: JSON.stringify({ v: 1, data: 3.7 }) });
    const zoom = createZoomController({ platform: createFakePlatform({ kind: 'tauri' }, stored) });
    expect(zoom.getZoom()).toBe(DEFAULT_ZOOM);
  });
});

describe('zoom shortcuts', () => {
  it('Tauri: Mod+= / Mod++ / Mod+- / Mod+0 zoom, with Mod resolved per OS', async () => {
    for (const [os, mod] of [
      ['windows', { ctrlKey: true }],
      ['macos', { metaKey: true }],
    ] as const) {
      const platform = createFakePlatform({ kind: 'tauri', os });
      const zoom = createZoomController({ platform });
      const registry = createShortcutRegistry({ runtime: 'tauri', os, getOpenPopups: () => [] });
      registerZoomShortcuts(registry, zoom);

      expect(registry.handleKeyDown(key({ key: '=', ...mod }))).toBe(true);
      await flush();
      expect(zoom.getZoom()).toBe(1.1);
      // Shift+= produces '+' (and so does the numpad key): bound by the produced character.
      expect(registry.handleKeyDown(key({ key: '+', shiftKey: true, ...mod }))).toBe(true);
      await flush();
      expect(zoom.getZoom()).toBe(1.25);
      expect(registry.handleKeyDown(key({ key: '-', ...mod, repeat: true }))).toBe(true);
      await flush();
      expect(zoom.getZoom()).toBe(1.1);
      expect(registry.handleKeyDown(key({ key: '0', ...mod }))).toBe(true);
      await flush();
      expect(zoom.getZoom()).toBe(1);
    }
  });

  it('zoom works even while a popup is open (a view setting, like browser zoom)', async () => {
    const platform = createFakePlatform({ kind: 'tauri', os: 'linux' });
    const zoom = createZoomController({ platform });
    const registry = createShortcutRegistry({ runtime: 'tauri', os: 'linux', getOpenPopups: () => ['dialog'] });
    registerZoomShortcuts(registry, zoom);
    expect(registry.handleKeyDown(key({ key: '=', ctrlKey: true }))).toBe(true);
    await flush();
    expect(zoom.getZoom()).toBe(1.1);
  });

  it('Tauri: the app is the only zoom owner — a handled chord never reaches window-level listeners', async () => {
    // Stand-in for Tauri's injected zoom-hotkey.js (zoomHotkeysEnabled, macOS/Linux): a window keydown
    // listener that ignores defaultPrevented and would zoom again by its own 0.2 steps.
    const injected = vi.fn();
    window.addEventListener('keydown', injected);
    const platform = createFakePlatform({ kind: 'tauri', os: 'linux' });
    const zoom = createZoomController({ platform });
    const registry = createShortcutRegistry({ runtime: 'tauri', os: 'linux', getOpenPopups: () => [] });
    const remove = registerZoomShortcuts(registry, zoom);
    // As App.tsx attaches it: below window.
    const detach = registry.attach(document);
    try {
      const press = (init: KeyboardEventInit): void => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      };
      press({ key: '=', ctrlKey: true });
      await flush();
      press({ key: '0', ctrlKey: true });
      // Held reset: auto-repeat keydowns are owned too.
      press({ key: '0', ctrlKey: true, repeat: true });
      await flush();
      expect(platform.mocks.setZoom.mock.calls).toEqual([[1.1], [1]]);
      expect(injected).not.toHaveBeenCalled();

      // Everything else still bubbles to window as usual.
      press({ key: 'k', ctrlKey: true });
      expect(injected).toHaveBeenCalledTimes(1);
    } finally {
      detach();
      remove();
      window.removeEventListener('keydown', injected);
    }
  });

  it('web: no binding at all, so the browser keeps its own zoom keys (never prevented)', () => {
    const platform = createFakePlatform({ kind: 'web', os: 'windows' });
    const zoom = createZoomController({ platform });
    const registry = createShortcutRegistry({ runtime: 'web', os: 'windows', getOpenPopups: () => [] });
    registerZoomShortcuts(registry, zoom);
    expect(registry.chordsFor(ZOOM_SHORTCUT_IDS.in)).toEqual([]);
    for (const pressed of ['=', '-', '0']) {
      const event = key({ key: pressed, ctrlKey: true });
      expect(registry.handleKeyDown(event)).toBe(false);
      expect(event.prevented).toBe(false);
    }
  });

  it('unregisters cleanly', () => {
    const zoom = createZoomController({ platform: createFakePlatform({ kind: 'tauri' }) });
    const registry = createShortcutRegistry({ runtime: 'tauri', os: 'linux' });
    const remove = registerZoomShortcuts(registry, zoom);
    expect(registry.list().map((entry) => entry.id)).toEqual(Object.values(ZOOM_SHORTCUT_IDS));
    remove();
    expect(registry.list()).toEqual([]);
  });
});
