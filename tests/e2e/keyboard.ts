/**
 * A model of a phone's on-screen keyboard for the e2e specs (no browser here has one). iOS Safari, and Android Chrome
 * without `interactive-widget=resizes-content`, shrink only the VISUAL viewport for the keyboard: the layout
 * viewport, `innerHeight` and `dvh` stay the screen's. So `modelKeyboard` replaces `window.visualViewport` in the top
 * document (an init script: before the app's first script) with one whose height is the real one less the keyboard
 * and whose `offsetTop` is the pan the test says the browser made; `keyboard` sets both and fires `resize` + `scroll`,
 * as a browser does. What it cannot model: the real keyboard's animation and event order, iOS's own focus pan and
 * auto-zoom, the address bar or iOS 26's floating toolbar, WebKit on a phone. A real phone confirms those.
 */
import type { Page } from '@playwright/test';

export interface KeyboardModel {
  /** The keyboard's height (0: none, or a hardware keyboard). */
  readonly keyboard?: number;
  /** How far the browser panned the visual viewport down the layout viewport. */
  readonly offsetTop?: number;
}

type KeyboardWindow = Window & { __keyboard?: (next: KeyboardModel) => void };

/** A portrait phone's screen (the compact layout), and an iPhone keyboard with its predictive bar (40% of it). */
export const PHONE = { width: 390, height: 844 } as const;
export const PHONE_KEYBOARD = 338;

export async function modelKeyboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.visualViewport;
    if (real === null || window.top !== window) return;
    const state = { keyboard: 0, offsetTop: 0 };
    const fake = new EventTarget();
    Object.defineProperties(fake, {
      height: { get: () => Math.max(0, real.height - state.keyboard) },
      width: { get: () => real.width },
      offsetTop: { get: () => state.offsetTop },
      offsetLeft: { get: () => 0 },
      pageTop: { get: () => window.scrollY + state.offsetTop },
      pageLeft: { get: () => window.scrollX },
      scale: { get: () => real.scale },
    });
    real.addEventListener('resize', () => fake.dispatchEvent(new Event('resize')));
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
    (window as KeyboardWindow).__keyboard = (next) => {
      Object.assign(state, { keyboard: 0, offsetTop: 0 }, next);
      fake.dispatchEvent(new Event('resize'));
      fake.dispatchEvent(new Event('scroll'));
    };
  });
}

/** The keyboard as the test says it is now (`{}`: gone). */
export function keyboard(page: Page, next: KeyboardModel): Promise<void> {
  return page.evaluate((n) => {
    (window as KeyboardWindow).__keyboard?.(n);
  }, next);
}

/** What the screen shows of the layout viewport, in its client coordinates. */
export function visibleArea(page: Page): Promise<{ readonly top: number; readonly bottom: number }> {
  return page.evaluate(() => {
    const vv = window.visualViewport;
    return { top: vv?.offsetTop ?? 0, bottom: (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight) };
  });
}
