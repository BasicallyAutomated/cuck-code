/**
 * Shared helpers for the chat e2e specs: catalog text (read from the copy modules, never retyped), dev-API
 * calls (`window.__app`), the announcer log and timeline probes.
 */
import type { Locator, Page } from '@playwright/test';
import type { RequestLogEntry } from '../../../src/api/protocol.ts';
import { en } from '../../../src/copy/en/index.ts';
import { brand } from '../brand.ts';
import { endpoint } from '../../harness/scenario.ts';
import { expect } from '../fixtures.ts';

export { en };

/** `{name}` placeholders filled like t() does (`{appName}` from the brand under test). */
export function fill(template: string, params: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (name === 'appName') return brand.app.name;
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * No approvals: the approvals mock adds its two runs' conversations (the newest of all) once its store is ready, which
 * may be before or after the conversation list's first page. Specs that count the list's pages, or open a conversation
 * by the row it takes in a short list, pin them out so the list does not depend on that timing.
 */
export const NO_APPROVAL_RUNS = endpoint('listApprovals', 'empty');

export const feed = (page: Page): Locator => page.locator('[role="feed"]');
export const articles = (page: Page): Locator => page.locator('[role="feed"] > article');
/**
 * The composer in view: New chat's (`chat.composer.label`) or an open chat's, which is the one chat's (the Code tab's
 * projectless chat page, `code.chats.composerLabel`; one chat, step 17c). Only one is on a page at a time.
 */
export const composer = (page: Page): Locator =>
  page
    .getByRole('textbox', { name: en.chat.composer.label })
    .or(page.getByRole('textbox', { name: en.code.chats.composerLabel }));
/** The open chat's feed (`role="feed"`, the one chat's transcript: `code.agent.transcript`). */
export const chatFeed = (page: Page): Locator => page.getByRole('feed', { name: en.code.agent.transcript });
export const action = (page: Page): Locator => page.locator('[data-ui="composer-action"]');

/** The timeline is mounted and revealed (Virtuoso hides the list until it has settled on the last message). */
/** Opens a message's More menu (hover brings the quiet bar in; touch screens always show it). */
export async function openMessageMenu(message: Locator): Promise<void> {
  await message.hover();
  await message.getByRole('button', { name: en.ui.messageActions.more }).click();
}

export async function waitForTimeline(page: Page): Promise<void> {
  await articles(page).last().waitFor({ state: 'visible', timeout: 30_000 });
}

/**
 * waitForTimeline, then the view has settled where a conversation opens: the last mounted article is the newest
 * message (its aria-posinset is the aria-setsize) and it is on screen. On a loaded machine the list can be revealed
 * while Virtuoso is still measuring tall rows (200% text, a phone), so `.last()` may briefly be an older row: a
 * test that reads the newest message's position, or focuses it before pressing keys, waits for this first.
 */
export async function waitForNewestMessage(page: Page): Promise<Locator> {
  await waitForTimeline(page);
  const last = articles(page).last();
  await expect
    .poll(
      () =>
        last.evaluate((article) => {
          const position = article.getAttribute('aria-posinset');
          return position !== null && position === article.getAttribute('aria-setsize');
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
  await expect(last).toBeInViewport();
  return last;
}

/** One history entry the router pushed: its URL and the page's clock (Date.now) when it did. */
export interface HistoryPush {
  readonly url: string;
  readonly at: number;
}

/**
 * Records every `history.pushState` (the router's navigations) with the page's clock, from the next load on, so a
 * test can tell when the user left a page — the moment the router did — rather than when the next one rendered.
 * The mock backend's clock follows the page's (api.worker's `syncClock`), so these compare with the request log's `at`.
 */
export async function recordHistoryPushes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pushes: { readonly url: string; readonly at: number }[] = [];
    Object.assign(window, { __historyPushes: pushes });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the history it was called on, below
    const push = History.prototype.pushState;
    History.prototype.pushState = function pushState(this: History, ...args: Parameters<History['pushState']>) {
      pushes.push({ url: new URL(String(args[2] ?? ''), location.href).pathname, at: Date.now() });
      push.apply(this, args);
    };
  });
}

/** The history entries pushed since this page loaded (see recordHistoryPushes), oldest first. */
export function historyPushes(page: Page): Promise<readonly HistoryPush[]> {
  return page.evaluate(() => (window as unknown as { __historyPushes: HistoryPush[] }).__historyPushes);
}

/** The api.worker request log (dev/e2e builds). */
export function requestLog(page: Page): Promise<readonly RequestLogEntry[]> {
  return page.evaluate(async () => {
    const log = window.__app?.requestLog;
    if (!log) throw new Error('requestLog dev API missing');
    return log();
  });
}

export function messageRequests(log: readonly RequestLogEntry[], conversationId?: string): RequestLogEntry[] {
  return log.filter(
    (entry) =>
      entry.endpoint === 'listMessages' &&
      (conversationId === undefined ||
        (entry.params as { readonly conversationId?: string } | null)?.conversationId === conversationId),
  );
}

/** The history pages the one chat read so far (`listCodeSessionMessages`), of one chat or of every one. */
export function sessionMessageRequests(log: readonly RequestLogEntry[], sessionId?: string): RequestLogEntry[] {
  return log.filter(
    (entry) =>
      entry.endpoint === 'listCodeSessionMessages' &&
      (sessionId === undefined || (entry.params as { readonly sessionId?: string } | null)?.sessionId === sessionId),
  );
}

/** The session an imported fixture conversation is (`/chat/<conversation id>` opens it: the import's redirect). */
export { importedSessionId } from '../../../src/mocks/chat.mock.ts';

/** Markdown parse requests sent to the worker so far. */
export function parseRequests(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const stats = window.__app?.markdownStats;
    if (!stats) throw new Error('markdownStats dev API missing');
    return (await stats()).client.parseRequests;
  });
}

export { announcements, recordAnnouncements } from '../../harness/announcements.ts';

/** Describes document.activeElement (for "focus never on body" assertions). */
export function activeElement(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return 'body';
    const label = active.getAttribute('aria-label') ?? active.getAttribute('data-ui') ?? '';
    return `${active.tagName.toLowerCase()}${label ? `[${label}]` : ''}`;
  });
}

/**
 * Records, on every painted frame from now on, where the article `key` is (its top, relative to the feed's
 * scroller), or null on a frame where it is not mounted. A message posted from an animation callback is
 * delivered after that frame's rendering, so each sample is what the frame showed. The first sample is where it is
 * when the recording starts (a page at a few frames a second may paint none before it stops). `stopRowTops` returns
 * them.
 */
export async function recordRowTops(page: Page, key: string): Promise<void> {
  await page.evaluate((rowKey) => {
    const state = { tops: [] as (number | null)[], stopped: false };
    (window as unknown as { __rowTops: typeof state }).__rowTops = state;
    const sample = (): void => {
      const row = document.querySelector(`article[data-key="${rowKey}"]`);
      const scroller = row?.closest('[data-virtuoso-scroller]');
      state.tops.push(row && scroller ? row.getBoundingClientRect().top - scroller.getBoundingClientRect().top : null);
    };
    const channel = new MessageChannel();
    const next = (): void => {
      requestAnimationFrame(() => {
        channel.port2.postMessage(null);
      });
    };
    channel.port1.onmessage = () => {
      sample();
      if (state.stopped) channel.port1.close();
      else next();
    };
    sample();
    next();
  }, key);
}

export function stopRowTops(page: Page): Promise<readonly (number | null)[]> {
  return page.evaluate(() => {
    const state = (window as unknown as { __rowTops?: { tops: (number | null)[]; stopped: boolean } }).__rowTops;
    if (!state) throw new Error('recordRowTops was not called');
    state.stopped = true;
    return [...state.tops];
  });
}

/**
 * Opens a conversation from the list the layout shows (the compact list is behind the thread's Back; the medium one
 * in the drawer, closed again once the conversation is chosen).
 */
export async function switchConversation(page: Page, title: string): Promise<void> {
  const back = page.getByRole('button', { name: en.chat.thread.back });
  if ((await back.count()) > 0) await back.click();
  await openFromSidebar(page, title);
  // Medium: choosing keeps the drawer (and focus in the list) open; the user closes it to read the conversation.
  const drawer = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('listbox', { name: en.chat.sidebar.listLabel }) });
  if ((await drawer.count()) > 0) {
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  }
}

/** Touch layouts: Enter inserts a newline and the Send button sends (the field says so: enterkeyhint). */
export async function isTouchComposer(page: Page): Promise<boolean> {
  return (await composer(page).getAttribute('enterkeyhint')) === 'enter';
}

/**
 * Sends a message the way the device's user does: Enter in the composer on desktop; on touch devices,
 * where Enter is a newline, the Send button — after which focus is put back in the field, as a keyboard
 * user's would be.
 */
export async function send(page: Page, text: string): Promise<void> {
  await composer(page).click();
  await composer(page).fill(text);
  if (await isTouchComposer(page)) {
    await action(page).click();
    await composer(page).focus();
  } else {
    await composer(page).press('Enter');
  }
}

/** Two painted frames: a scroll event, then the rows it brings in. */
function twoFrames(page: Page): Promise<unknown> {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/**
 * `target` (something inside the feed), brought into it first. The feed is virtualized, so on a short or narrow
 * view (320 px, 200% text) an older message is not rendered until the reader scrolls up to it: the feed is
 * scrolled up a page at a time, with a wheel like a user's, until the target is there.
 */
export async function revealInFeed(page: Page, target: Locator): Promise<Locator> {
  await waitForTimeline(page);
  for (let scrolled = 0; scrolled < 50 && (await target.count()) === 0; scrolled++) {
    await feed(page).evaluate((element) => {
      const scroller = element.closest<HTMLElement>('[data-virtuoso-scroller]');
      if (!scroller) return;
      const step = Math.max(scroller.clientHeight, 40);
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -step, bubbles: true }));
      scroller.scrollBy({ top: -step });
    });
    await twoFrames(page);
  }
  // A rendered target out of view is reached like a reader would: a small wheel up hands the view over first. A
  // bare programmatic scroll is not the user's, so a feed that follows the newest message pins itself back to the
  // bottom on its next height change; in Chromium the click usually lands first, in WebKit it does not.
  await target.first().evaluate((element) => {
    const scroller = element.closest<HTMLElement>('[data-virtuoso-scroller]');
    if (!scroller) return;
    const view = scroller.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (box.top >= view.top && box.bottom <= view.bottom) return;
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true }));
  });
  await target.first().scrollIntoViewIfNeeded();
  return target;
}

/** The message at `position` in the conversation (1-based: its `aria-posinset`), brought into the feed. */
export function messageAt(page: Page, position: number): Promise<Locator> {
  return revealInFeed(page, page.locator(`[role="feed"] > article[aria-posinset="${String(position)}"]`));
}

/**
 * The conversation list, shown: a column on expanded layouts and the page on compact are on screen already; on
 * medium the list is in the sidebar drawer, which is opened (as a user would, with its button).
 */
export async function showConversationList(page: Page): Promise<Locator> {
  const list = page.getByRole('listbox', { name: en.chat.sidebar.listLabel });
  if ((await page.locator('html').getAttribute('data-layout')) === 'medium' && !(await list.isVisible())) {
    await page.getByRole('button', { name: en.shell.sidebar.open }).click();
    await expect(list).toBeVisible();
  }
  return list;
}

/**
 * The conversation option named `title`, shown (the drawer opened on medium) and brought into the list. The list
 * is virtualized: on a short viewport (320×256) the option may not be rendered yet, so the list is scrolled a page
 * at a time, like a user would, until it is.
 */
export async function revealConversation(page: Page, title: string | RegExp): Promise<Locator> {
  const list = await showConversationList(page);
  const option = list.getByRole('option', { name: title }).first();
  // Loaded first: scrolling an empty (still loading) list does nothing, and its rows arrive later.
  await expect(list.getByRole('option').first()).toBeAttached();
  // From the top (coming back to the list puts the conversation the user left in view, not the top). A
  // wheel first, like a user's: it ends the list's own keyboard chase of that row. Always, not only when the
  // option is missing: an option rendered at first (overscan near the top) is virtualized away as the list
  // finishes bringing that row into view, and a click would then wait for it forever.
  await list.evaluate((element) => {
    const scroller = element.closest<HTMLElement>('[data-virtuoso-scroller]') ?? element;
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -scroller.scrollTop, bubbles: true }));
    scroller.scrollTop = 0;
  });
  await twoFrames(page);
  for (let scrolled = 0; scrolled < 50 && (await option.count()) === 0; scrolled++) {
    await list.evaluate((element) => {
      const scroller = element.closest<HTMLElement>('[data-virtuoso-scroller]') ?? element;
      const step = Math.max(scroller.clientHeight, 40);
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: step, bubbles: true }));
      scroller.scrollBy({ top: step });
    });
    await twoFrames(page);
  }
  return option;
}

/** Opens a conversation from the sidebar (client-side navigation: the in-memory backend survives). */
export async function openFromSidebar(page: Page, title: string): Promise<void> {
  await (await revealConversation(page, title)).click();
}
