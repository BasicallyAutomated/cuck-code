/**
 * Waits (once per document, with a timeout) for the brand fonts before the timeline first mounts: Virtuoso
 * measures every row on mount, and a late font swap would re-measure — and shift — every visible row.
 *
 * The families come from the generated tokens (--font-sans / --font-mono / --font-display: headings inside
 * messages and the conversation's title use the display face) and the size from the root's computed style, so
 * nothing here names a font. Engines without the CSS Font Loading API (jsdom) resolve at
 * once; a font that never loads only costs the timeout.
 */
import { useSyncExternalStore } from 'react';

export const FONT_WAIT_MS = 1_500;

let ready = typeof document === 'undefined' || !('fonts' in document);
let waiting: Promise<void> | undefined;
const listeners = new Set<() => void>();

function settle(): void {
  if (ready) return;
  ready = true;
  for (const listener of [...listeners]) listener();
}

export function waitForBrandFonts(timeoutMs: number = FONT_WAIT_MS): Promise<void> {
  if (ready) return Promise.resolve();
  waiting ??= new Promise<void>((resolve) => {
    const finish = (): void => {
      settle();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      const root = getComputedStyle(document.documentElement);
      const size = root.fontSize;
      const families = ['--font-sans', '--font-mono', '--font-display'].map((token) =>
        root.getPropertyValue(token).trim(),
      );
      const loads = families
        .filter((family) => family !== '')
        .map((family) => document.fonts.load(`${size} ${family}`));
      void Promise.allSettled(loads).then(() => {
        clearTimeout(timer);
        finish();
      });
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
  return waiting;
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  void waitForBrandFonts();
  return () => {
    listeners.delete(listener);
  };
};

/** True once the brand fonts are loaded (or the wait timed out). */
export function useBrandFontsReady(): boolean {
  return useSyncExternalStore(subscribe, () => ready);
}
