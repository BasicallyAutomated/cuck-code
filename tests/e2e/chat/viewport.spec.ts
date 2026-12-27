/**
 * The chat page and the visual viewport. The on-screen keyboard: iOS Safari shrinks only the VISUAL viewport for it,
 * never the layout viewport, so the shell's frame (fixed to the layout viewport) is sized to what the screen shows
 * above the keyboard (src/app/shell/keyboard-frame.ts) and the composer sits right above it (2026-11-30: the
 * composer stayed under the keyboard). Pinch-zoom (a phone, or a trackpad pinch on desktop) also makes the visual
 * viewport smaller than the layout viewport; that must never shrink the frame and squeeze the thread.
 *
 * The keyboard is a MODEL (../keyboard.ts: `window.visualViewport` replaced, the layout viewport the window's, as on
 * iOS); what it cannot model is listed there, and a real iPhone confirms it.
 * Pinch-zoom is real (Chromium only: page scale comes from the DevTools protocol, Emulation.setPageScaleFactor).
 */
import type { Page } from '@playwright/test';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { expect, test } from '../fixtures.ts';
import { keyboard, modelKeyboard, PHONE, PHONE_KEYBOARD as KEYBOARD } from '../keyboard.ts';
import { composer, waitForTimeline } from './support.ts';

interface Seen {
  readonly fitted: boolean;
  readonly frameTop: number;
  readonly frameBottom: number;
  readonly composerTop: number;
  readonly composerBottom: number;
  readonly visibleTop: number;
  readonly visibleBottom: number;
  readonly innerHeight: number;
  readonly scrollY: number;
  readonly thread: number;
  readonly scale: number;
}

function seen(page: Page): Promise<Seen> {
  return composer(page).evaluate((field) => {
    const frame = document.querySelector<HTMLElement>('[data-app-frame]');
    const f = frame?.getBoundingClientRect();
    const c = field.getBoundingClientRect();
    const vv = window.visualViewport;
    return {
      fitted: frame?.hasAttribute('data-keyboard') ?? false,
      frameTop: f?.top ?? Number.NaN,
      frameBottom: f?.bottom ?? Number.NaN,
      composerTop: c.top,
      composerBottom: c.bottom,
      visibleTop: vv?.offsetTop ?? 0,
      visibleBottom: (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight),
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      thread:
        document.querySelector('[role="feed"]')?.closest<HTMLElement>('[data-virtuoso-scroller]')?.clientHeight ?? 0,
      scale: vv?.scale ?? 1,
    };
  });
}

/**
 * The frame is exactly the visible part of the screen and the composer is inside it: above the keyboard. (Not the
 * composer on a screen too short for the page, where main scrolls as a whole: a landscape phone with its keyboard.)
 */
async function expectAboveKeyboard(page: Page, label: string, withComposer = true): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await seen(page);
        return s.fitted && Math.abs(s.frameTop - s.visibleTop) <= 1 && Math.abs(s.frameBottom - s.visibleBottom) <= 1;
      },
      { message: `${label}: the frame is the visible part of the screen` },
    )
    .toBe(true);
  const s = await seen(page);
  expect(s.scrollY, `${label}: the document never scrolls`).toBe(0);
  if (!withComposer) return;
  expect(s.composerBottom, `${label}: the composer is above the keyboard (${JSON.stringify(s)})`).toBeLessThanOrEqual(
    s.visibleBottom,
  );
  expect(s.composerTop, `${label}: and on the screen`).toBeGreaterThanOrEqual(s.visibleTop);
}

/** The keyboard gone: the frame is the whole viewport again. */
async function expectWhole(page: Page, label: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = await seen(page);
        return !s.fitted && s.frameTop === 0 && Math.abs(s.frameBottom - s.innerHeight) <= 1;
      },
      { message: `${label}: the frame is the whole viewport` },
    )
    .toBe(true);
}

test.describe('visual viewport', { tag: '@skip-variants' }, () => {
  test('the on-screen keyboard: the frame is what the screen shows above it, the composer right above the keyboard', async ({
    page,
    scenario,
  }) => {
    await modelKeyboard(page);
    await page.setViewportSize(PHONE);
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    await composer(page).focus();
    await expectWhole(page, 'before the keyboard');
    const before = await seen(page);

    // The keyboard comes up over the bottom 40% of the screen; the browser did not pan (the locked document).
    const height = KEYBOARD;
    await keyboard(page, { keyboard: height });
    await expectAboveKeyboard(page, 'keyboard up');
    // Its predictive bar goes and comes back: followed both ways.
    await keyboard(page, { keyboard: height - 44 });
    await expectAboveKeyboard(page, 'predictive bar gone');
    await keyboard(page, { keyboard: height });
    await expectAboveKeyboard(page, 'predictive bar back');
    // The browser panned anyway (iOS's focus pan), the keyboard's height and part of it: the frame follows the pan.
    await keyboard(page, { keyboard: height, offsetTop: height });
    await expectAboveKeyboard(page, 'panned all the way');
    await keyboard(page, { keyboard: height, offsetTop: Math.round(height / 3) });
    await expectAboveKeyboard(page, 'panned part of the way');
    // Another field takes focus with the keyboard still up (nothing about the visual viewport changes): unchanged.
    await composer(page).blur();
    await keyboard(page, { keyboard: height });
    await expectAboveKeyboard(page, 'focus elsewhere, keyboard still up');

    // Gone (the Done key or a tap outside: the visual viewport is the screen again), or a hardware keyboard.
    await keyboard(page, {});
    await expectWhole(page, 'keyboard gone');
    expect((await seen(page)).thread, 'the thread is its whole height again').toBe(before.thread);
  });

  test('rotating with the keyboard up', async ({ page, scenario }) => {
    await modelKeyboard(page);
    await page.setViewportSize(PHONE);
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    await keyboard(page, { keyboard: KEYBOARD });
    await expectAboveKeyboard(page, 'before rotating');
    // Landscape: the keyboard leaves about 190px of a 390px-high screen.
    await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
    await keyboard(page, { keyboard: 200 });
    await expectAboveKeyboard(page, 'rotated', false);
    await keyboard(page, {});
    await expectWhole(page, 'landscape, keyboard gone');
    await page.setViewportSize(PHONE);
    await expectWhole(page, 'back in portrait');
  });

  test('pinch-zoom is not the on-screen keyboard: the frame stays whole, the thread keeps its height', async ({
    page,
    scenario,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'page scale is set through the DevTools protocol (Chromium only)');
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    const before = await seen(page);
    expect(before.fitted).toBe(false);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
      await expect.poll(async () => (await seen(page)).scale).toBeGreaterThan(1.5);
      // Zoomed, with nothing focused …
      await page.waitForTimeout(200);
      expect(await seen(page)).toMatchObject({ fitted: false, thread: before.thread });
      // … and with the composer focused (a keyboard would be up on a phone, but the zoom is not it).
      await composer(page).focus();
      await page.waitForTimeout(200);
      expect(await seen(page)).toMatchObject({ fitted: false, thread: before.thread });
    } finally {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }).catch(() => undefined);
      await cdp.detach().catch(() => undefined);
    }
  });
});
