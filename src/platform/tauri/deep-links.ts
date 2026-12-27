/**
 * Links the OS hands the desktop app (capability `reach.deepLinks`; src-tauri/src/deep_links.rs): Rust appends each
 * URL to `window.__APP_DEEP_LINKS__` and dispatches `app-deep-link` (a script it evaluates in the page, no IPC). A
 * subscriber gets the ones already there (the links that started the app) and every later one, each once. The URLs are
 * raw and unchecked here: the app's deep-link router decides what they open (src/app/deep-links).
 */
import type { PlatformDeepLinks } from '../types.ts';

export const DEEP_LINKS_GLOBAL = '__APP_DEEP_LINKS__';
export const DEEP_LINK_EVENT = 'app-deep-link';

/** The slice of `window` used here (tests pass a fake). */
export interface DeepLinkWindow {
  readonly [DEEP_LINKS_GLOBAL]?: unknown;
  addEventListener(type: typeof DEEP_LINK_EVENT, listener: () => void): void;
  removeEventListener(type: typeof DEEP_LINK_EVENT, listener: () => void): void;
}

export function createNativeDeepLinks(win: DeepLinkWindow = window): PlatformDeepLinks {
  return {
    subscribe(listener) {
      let seen = 0;
      const drain = (): void => {
        const all: unknown = win[DEEP_LINKS_GLOBAL];
        if (!Array.isArray(all)) return;
        for (; seen < all.length; seen += 1) {
          const url: unknown = all[seen];
          if (typeof url === 'string') listener(url);
        }
      };
      drain();
      win.addEventListener(DEEP_LINK_EVENT, drain);
      return () => {
        win.removeEventListener(DEEP_LINK_EVENT, drain);
      };
    },
  };
}
