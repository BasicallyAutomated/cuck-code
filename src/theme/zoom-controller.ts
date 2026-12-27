/**
 * ZoomController — device-local app zoom (80–200%), applied through `platform.setZoom` (Tauri webview zoom).
 *
 * On the web the browser's own zoom applies and the app never fights it: `supported` is false, nothing is
 * stored or applied, and the zoom shortcuts have no web binding (see ./shortcuts.ts), so Ctrl/Cmd +/- reach
 * the browser untouched.
 *
 * Storage: versioned JSON under STORAGE_KEYS.zoom (only the app reads it; theme-boot does not).
 */
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { readVersioned, writeVersioned } from '../lib/storage.ts';
import { asSafeStorage, type Platform } from '../platform/index.ts';

/** Fixed steps (browser-like), so keyboard zoom and the Settings select always agree. */
export const ZOOM_LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export const DEFAULT_ZOOM = 1;

const ZOOM_STORAGE_VERSION = 1;

export type ZoomPlatform = Pick<Platform, 'kind' | 'storage' | 'setZoom' | 'log'>;

/** Function properties (not methods): safe to pass around unbound (useSyncExternalStore, shortcut handlers). */
export interface ZoomController {
  /** False on the web (browser zoom applies). */
  readonly supported: boolean;
  readonly getZoom: () => number;
  readonly subscribe: (listener: () => void) => () => void;
  /** Snaps to the nearest step, persists and applies it. */
  readonly setZoom: (level: number) => Promise<void>;
  readonly zoomIn: () => Promise<void>;
  readonly zoomOut: () => Promise<void>;
  readonly reset: () => Promise<void>;
  /** Applies the stored zoom natively. Returns the stop function. */
  readonly start: () => () => void;
}

/** Nearest step (ties go to the smaller one); non-finite input means the default. */
export function snapZoom(level: number): number {
  if (!Number.isFinite(level)) return DEFAULT_ZOOM;
  let best: number = DEFAULT_ZOOM;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const step of ZOOM_LEVELS) {
    const distance = Math.abs(step - level);
    if (distance < bestDistance) {
      best = step;
      bestDistance = distance;
    }
  }
  return best;
}

const isZoomLevel = (value: unknown): value is number =>
  typeof value === 'number' && (ZOOM_LEVELS as readonly number[]).includes(value);

export function createZoomController(options: { readonly platform: ZoomPlatform }): ZoomController {
  const { platform } = options;
  const supported = platform.kind === 'tauri';
  const storage = asSafeStorage(platform.storage);
  const listeners = new Set<() => void>();
  const read = (): number =>
    supported
      ? readVersioned(STORAGE_KEYS.zoom, {
          version: ZOOM_STORAGE_VERSION,
          validate: isZoomLevel,
          fallback: DEFAULT_ZOOM,
          storage,
        })
      : DEFAULT_ZOOM;

  let zoom = read();

  const applyNative = async (level: number): Promise<void> => {
    try {
      await platform.setZoom(level);
    } catch {
      platform.log('warn', 'zoom.apply.failed');
    }
  };

  const setZoom = async (level: number): Promise<void> => {
    if (!supported) return;
    const next = snapZoom(level);
    if (next === zoom) return;
    zoom = next;
    writeVersioned(STORAGE_KEYS.zoom, ZOOM_STORAGE_VERSION, next, storage);
    for (const listener of [...listeners]) listener();
    await applyNative(next);
  };

  const step = (direction: 1 | -1): Promise<void> => {
    const index = ZOOM_LEVELS.findIndex((level) => level === zoom);
    const next = ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index + direction))];
    return next === undefined ? Promise.resolve() : setZoom(next);
  };

  return {
    supported,
    getZoom: () => zoom,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setZoom,
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    reset: () => setZoom(DEFAULT_ZOOM),
    start: () => {
      const stored = read();
      if (stored !== zoom) {
        zoom = stored;
        for (const listener of [...listeners]) listener();
      }
      // The webview starts at 100%: only a stored non-default level needs applying.
      if (supported && zoom !== DEFAULT_ZOOM) void applyNative(zoom);
      return () => undefined;
    },
  };
}
