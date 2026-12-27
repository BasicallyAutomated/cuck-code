/**
 * History paging end to end on the one chat (an imported chat is a session: `listCodeSessionMessages`, a page of
 * the history): laziness (only the opened chat is fetched, one page when it opens, nothing more without
 * scrolling), a short chat has no "Load earlier messages", a failed page (inline error + Retry, reading position kept
 * to the pixel in every painted frame), and the keyboard path to the very first of 10,000 messages through "Load
 * earlier messages". (The old Chat view's buffering ahead and its beginning marker went with that view.)
 */
import type { Page } from '@playwright/test';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import {
  articles,
  en,
  feed,
  importedSessionId,
  recordRowTops,
  requestLog,
  sessionMessageRequests,
  stopRowTops,
  switchConversation,
  waitForTimeline,
} from './support.ts';

const HUGE_TITLE = 'Long-running thread (10,000 messages)';
const HUGE = importedSessionId(MOCK_CONVERSATION_IDS.huge);
const loadEarlierName = en.code.agent.history.loadEarlier;

const settle = (ms = 600): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits until the feed holds still: its scroll offset and every rendered row's place the same over 5 painted frames
 * (at most 10 s). WebKit on a loaded machine paints a few frames a second, and the view applies a focus scroll over
 * several of them: a reading position read before that is a place the view is leaving, not the reader's.
 */
async function holdStill(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const read = (): string => {
      const scroller = document.querySelector('[role="feed"]')?.closest('[data-virtuoso-scroller]');
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const rows = [...document.querySelectorAll<HTMLElement>('[role="feed"] > article')].map(
        (article) => `${article.dataset['key'] ?? ''}@${String(Math.round(article.getBoundingClientRect().top - top))}`,
      );
      return `${String(scroller?.scrollTop ?? 0)}|${rows.join(',')}`;
    };
    const frame = (): Promise<void> =>
      new Promise((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
      });
    const until = performance.now() + 10_000;
    let last = read();
    for (let still = 0; still < 5 && performance.now() < until;) {
      await frame();
      const now = read();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
}

test.describe('history paging', () => {
  test('only the opened chat is fetched, one page of its latest messages, and nothing more unasked', async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    await waitForTimeline(page);
    await settle(1_000);
    const log = await requestLog(page);
    const pages = sessionMessageRequests(log);
    // Nothing else was opened, so nothing else was fetched.
    expect(new Set(pages.map((entry) => (entry.params as { sessionId: string }).sessionId))).toEqual(new Set([HUGE]));
    // The newest page: no cursor, the history page's size; it arrived.
    const first = pages[0]?.params as { query: { limit: number; before?: string } };
    expect(first.query.before).toBeUndefined();
    expect(first.query.limit).toBeGreaterThan(0);
    expect(pages.every((entry) => entry.outcome === 'ok')).toBe(true);
    // Opened at its newest message, the older history waits for the person: one page, and "Load earlier" offered.
    expect(pages).toHaveLength(1);
    await expect(page.getByRole('button', { name: loadEarlierName })).toBeAttached();
    // Stable: no more requests without scrolling.
    await settle(1_000);
    expect(sessionMessageRequests(await requestLog(page))).toHaveLength(1);
  });

  test('opening a chat again without scrolling reads one page, never more', async ({ page, scenario }) => {
    test.setTimeout(60_000);
    await scenario.goto('chat');
    await switchConversation(page, HUGE_TITLE);
    await waitForTimeline(page);
    await settle(1_500);
    const reads = async (id: string): Promise<number> => sessionMessageRequests(await requestLog(page), id).length;
    expect(await reads(HUGE)).toBe(1);
    for (let visit = 2; visit <= 3; visit++) {
      await switchConversation(page, 'Markdown formatting tour');
      await waitForTimeline(page);
      await settle();
      const before = await reads(HUGE);
      await switchConversation(page, HUGE_TITLE);
      await waitForTimeline(page);
      await settle(1_500);
      // Each visit asks for its newest page again (the chat may have moved), and for no older one.
      const pages = sessionMessageRequests(await requestLog(page), HUGE);
      expect(pages.length, `visit ${String(visit)}`).toBe(before + 1);
      expect(pages.every((entry) => (entry.params as { query: { before?: string } }).query.before === undefined)).toBe(
        true,
      );
    }
  });

  test('a short chat has no earlier history to load and nothing older is requested', async ({ page, scenario }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
    await waitForTimeline(page);
    await expect(page.getByRole('button', { name: loadEarlierName })).toHaveCount(0);
    const scroller = feed(page).locator('xpath=ancestor::*[@data-virtuoso-scroller][1]');
    await scroller.evaluate((element) => {
      element.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true }));
      element.scrollTop = 0;
    });
    await settle();
    expect(sessionMessageRequests(await requestLog(page))).toHaveLength(1);
    await expect(feed(page).locator('article[aria-posinset="1"]')).toBeAttached();
  });

  test('a failed page shows an inline Retry and keeps the reading position to the pixel', async ({
    page,
    scenario,
  }) => {
    // The chat's first page is the endpoint's first call; the second fails.
    await scenario.goto(
      { conversationId: MOCK_CONVERSATION_IDS.huge },
      endpoint('listCodeSessionMessages', 'error', 2),
    );
    await waitForTimeline(page);
    await settle();
    const loadEarlier = page.getByRole('button', { name: loadEarlierName });
    const retry = page.getByRole('button', { name: en.errors.retry });
    const busy = loadEarlier.and(page.locator('[aria-busy="true"]'));
    await expect(loadEarlier).toBeVisible();
    // The second page is asked for by the person's press, or by the view itself: focusing "Load earlier" scrolls it
    // into view, at the top of the loaded history, where the view asks for the next page on its own (HistoryEdge).
    // Either way the reader is at the top of the loaded history, and the anchor is the first message fully in view
    // once the control has focus. A page the view asked for is let finish first (it can fail while the person reaches
    // for the control: then the Retry has taken the place of "Load earlier", with its focus).
    await loadEarlier.focus();
    await expect(busy).toHaveCount(0, { timeout: 15_000 });
    await retry.or(loadEarlier).first().focus();
    await settle(300);
    await holdStill(page);
    const anchor = await page.evaluate(() => {
      const scroller = document.querySelector('[role="feed"]')?.closest('[data-virtuoso-scroller]');
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const first = [...document.querySelectorAll<HTMLElement>('[role="feed"] > article')].find(
        (article) => article.getBoundingClientRect().top >= top,
      );
      return first?.dataset['key'] ?? '';
    });
    // Where the anchor row is in every painted frame from here on (a single sample could miss a frame).
    await recordRowTops(page, anchor);
    const drift = async (): Promise<number> => {
      const tops = await stopRowTops(page);
      const first = tops[0];
      if (first === undefined || first === null) return Number.POSITIVE_INFINITY;
      // A frame without the row (unmounted) is a frame without the reader's place on screen.
      return Math.max(...tops.map((top) => (top === null ? Number.POSITIVE_INFINITY : Math.abs(top - first))));
    };
    if ((await retry.count()) === 0) {
      // Not failed yet: a page in flight finishes first, then the press asks for the one that fails.
      await expect(busy).toHaveCount(0, { timeout: 15_000 });
      if ((await retry.count()) === 0) await page.keyboard.press('Enter');
    }
    await expect(retry).toBeVisible();
    await expect(page.getByText(en.errors.code.server)).toBeVisible();
    // The focused control that failed handed focus to the Retry that took its place.
    await expect(retry).toBeFocused();
    await settle(300);
    expect(await drift()).toBeLessThanOrEqual(1);
    // No automatic retry.
    await settle();
    expect(sessionMessageRequests(await requestLog(page)).filter((entry) => entry.outcome === 'error')).toHaveLength(1);
    const okBefore = sessionMessageRequests(await requestLog(page)).filter((entry) => entry.outcome === 'ok').length;
    // Retry from the keyboard; the page arrives above the anchor, which stays put — in every frame.
    await retry.focus();
    await recordRowTops(page, anchor);
    await page.keyboard.press('Enter');
    await expect(retry).toHaveCount(0);
    // The Retry disappeared under focus: focus moved to "Load earlier messages", which took its place.
    await expect(loadEarlier).toBeFocused();
    await expect
      .poll(async () => sessionMessageRequests(await requestLog(page)).filter((entry) => entry.outcome === 'ok').length)
      .toBeGreaterThanOrEqual(okBefore + 1);
    await settle(600);
    expect(await drift()).toBeLessThanOrEqual(1);
    await expect(articles(page).first()).toBeAttached();
  });

  test('keyboard only: "Load earlier messages" reaches message 1 of 10,000', async ({ page, scenario }) => {
    test.setTimeout(240_000);
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    await waitForTimeline(page);
    const pageSize = (sessionMessageRequests(await requestLog(page))[0]?.params as { query: { limit: number } }).query
      .limit;
    const loadEarlier = page.getByRole('button', { name: loadEarlierName });
    const loaded = async (): Promise<number> =>
      sessionMessageRequests(await requestLog(page)).filter((entry) => entry.outcome === 'ok').length;
    for (let presses = 0; presses < Math.ceil(10_000 / pageSize) + 5; presses++) {
      // A page in flight replaces the button with its loading line: wait until the button (or the end) is there.
      await expect(page.getByText(en.code.agent.history.loadingEarlier)).toHaveCount(0, { timeout: 15_000 });
      if ((await loadEarlier.count()) === 0) break;
      const before = await loaded();
      await loadEarlier.focus();
      await page.keyboard.press('Enter');
      // One page per press (keyboard only — no wheel, no scrolling API).
      await expect.poll(loaded, { timeout: 15_000 }).toBeGreaterThan(before);
    }
    // The whole chat is here: nothing more to load, its first message is the feed's first row.
    await expect(loadEarlier).toHaveCount(0);
    await expect(feed(page).locator('article[aria-posinset="1"]')).toBeAttached();
    await expect(articles(page).first()).toHaveAttribute('aria-setsize', '10000');
    // The control is gone; focus moved to the first message instead of <body>.
    const focused = page.locator('article:focus');
    await expect(focused).toHaveAttribute('aria-posinset', '1');
    await expect(focused).toHaveAttribute('aria-setsize', '10000');
  });
});
