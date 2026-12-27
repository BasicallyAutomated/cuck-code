/**
 * Keyboard and focus on the one chat (an imported chat is a session; `/chat/<conversation>` opens it): Enter /
 * Shift+Enter / IME, the chat shortcuts (and when they yield), the feed's keys
 * (PageUp/PageDown between messages, Ctrl+Home / Ctrl+End out of the feed), focus that survives
 * virtualization (parked on the feed, back on the row when it mounts again), controls that disappear under
 * focus ("Load earlier" → Retry, "Jump to latest", the conversation list's paging footer), the focus table
 * (choosing a conversation, New chat from the drawer, Back on the compact layout), and copy-to-clipboard
 * read back.
 */
import type { Locator, Page } from '@playwright/test';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { endpoint } from '../../harness/scenario.ts';
import { clipboardReader } from '../clipboard.ts';
import { expect, test } from '../fixtures.ts';
import {
  action,
  announcements,
  composer,
  en,
  feed,
  isTouchComposer,
  openFromSidebar,
  NO_APPROVAL_RUNS,
  showConversationList,
  recordAnnouncements,
  requestLog,
  sessionMessageRequests,
  waitForNewestMessage,
  waitForTimeline,
} from './support.ts';

const layoutOf = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => document.documentElement.dataset['layout']);

/** The timeline's scroller (the sidebar list has its own). */
const timelineScroller = (page: Page): Locator => feed(page).locator('xpath=ancestor::*[@data-virtuoso-scroller][1]');

const WELCOME = { conversationId: MOCK_CONVERSATION_IDS.welcome } as const;

/** The person loads `count` earlier pages of the open chat, by its "Load earlier messages" (a long chat opens on its latest). */
async function loadEarlierPages(page: Page, count: number): Promise<void> {
  const loadEarlier = page.getByRole('button', { name: en.code.agent.history.loadEarlier });
  for (let loaded = 0; loaded < count; loaded++) {
    const before = sessionMessageRequests(await requestLog(page)).length;
    await loadEarlier.click();
    await expect.poll(async () => sessionMessageRequests(await requestLog(page)).length).toBeGreaterThan(before);
    await expect(page.getByText(en.code.agent.history.loadingEarlier)).toHaveCount(0, { timeout: 15_000 });
  }
}

/**
 * The user scrolls the feed with the wheel (up: `by` negative, or to the very top with `by: 'top'`; down to the
 * bottom with `by: 'bottom'`) until `settled` holds, scrolling again if a scroll did not take. WebKit (the iPhone
 * project) can drop a scrollTop write when Virtuoso's scrollBy for a row it is still measuring lands in the same
 * frame (a thread opened a moment ago is still buffering older pages): the scrollBy applies to the position before
 * the write, and the view stays where it was. Measured on vega at 10 workers: 6 of 100 runs of the unchanged test
 * failed so, and an instrumented copy logged the write, then Virtuoso's scrollBy, then a scroll event at the old
 * position plus the scrollBy. A reader whose scroll did not take scrolls again; so does the test.
 */
async function scrollFeed(page: Page, by: number | 'top' | 'bottom', settled: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await timelineScroller(page).evaluate((scroller, amount) => {
      const deltaY = amount === 'bottom' ? 3_000 : amount === 'top' ? -3_000 : amount;
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true }));
      scroller.scrollTop =
        amount === 'top' ? 0 : amount === 'bottom' ? scroller.scrollHeight : Math.max(0, scroller.scrollTop + amount);
    }, by);
    await settled();
  }).toPass({ timeout: 20_000 });
}

test.describe('composer keys', () => {
  test('Enter sends, Shift+Enter is a newline, and IME composition never sends', async ({
    page,
    scenario,
    browserName,
  }) => {
    await scenario.goto(WELCOME);
    await waitForTimeline(page);
    if (await isTouchComposer(page)) {
      // Touch: Enter is always a newline; the Send button sends.
      await composer(page).click();
      await page.keyboard.type('one');
      await page.keyboard.press('Enter');
      await page.keyboard.type('two');
      await expect(composer(page)).toHaveValue('one\ntwo');
      await expect(action(page)).toHaveAttribute('data-mode', 'send');
      return;
    }
    await composer(page).click();
    await page.keyboard.type('first line');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('second line');
    await expect(composer(page)).toHaveValue('first line\nsecond line');

    // A key the input method owns (isComposing, keyCode 229, or between compositionstart/end).
    await composer(page).evaluate((field) => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }),
      );
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    // Nothing was sent: no reply started and the text is still in the field.
    await expect(action(page)).toHaveAttribute('data-mode', 'send');
    await expect(composer(page)).toHaveValue(/first line\nsecond line/);
    await composer(page).evaluate((field) => {
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await page.waitForTimeout(50);
    // WebKit inserts the newline itself for the IME Enter above; Chromium/Firefox ignore the synthetic event.
    test.info().annotations.push({ type: 'engine', description: browserName });
    await page.keyboard.press('Enter');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await expect(composer(page)).toHaveValue('');
  });
});

test.describe('shortcuts', () => {
  test('new chat (web chord) and focus-composer; Escape stops only from the thread or composer', async ({
    page,
    scenario,
    shortcuts,
  }) => {
    await scenario.goto(WELCOME);
    await waitForTimeline(page);
    test.skip(
      await page.evaluate(() => document.documentElement.dataset['layout'] !== 'expanded'),
      'the sidebar column (a focus target outside the thread) exists on the expanded layout only',
    );
    // Mod+/ focuses the composer from anywhere.
    await page.getByRole('button', { name: en.chat.sidebar.newChat }).focus();
    await shortcuts.press('Mod+/');
    await expect(composer(page)).toBeFocused();

    // Escape outside the thread/composer does not stop a reply.
    await composer(page).fill('Keep going');
    await composer(page).press('Enter');
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    await page.getByRole('button', { name: en.chat.sidebar.newChat }).focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    // From the composer it does.
    await composer(page).focus();
    await page.keyboard.press('Escape');
    await expect(action(page)).toHaveAttribute('data-mode', 'send', { timeout: 20_000 });

    // New chat (web: Mod+Shift+O) — the composer of /chat gets focus.
    await shortcuts.press('Mod+Shift+O');
    await expect(page).toHaveURL(new RegExp(`${paths.home()}$`));
    await expect(page.getByRole('heading', { level: 2, name: en.chat.welcome.title })).toBeVisible();
    await expect(composer(page)).toBeFocused();
  });
});

test.describe('the feed', () => {
  test('PageUp/PageDown move between messages; Ctrl+End reaches the composer; Ctrl+Home leaves upwards', async ({
    page,
    scenario,
  }) => {
    // At 200% text the rows are taller than the overscan: every move mounts its target first, and Virtuoso
    // may drop and re-mount it while measuring. Focus must still land on it, every time.
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
    const last = await waitForNewestMessage(page);
    const position = Number(await last.getAttribute('aria-posinset'));
    await last.getByRole('button', { name: en.ui.messageActions.copy }).focus();
    await expect(last.getByRole('button', { name: en.ui.messageActions.copy })).toBeFocused();
    await page.keyboard.press('PageUp');
    await expect(page.locator('article:focus')).toHaveAttribute('aria-posinset', String(position - 1));
    await page.keyboard.press('PageUp');
    await expect(page.locator('article:focus')).toHaveAttribute('aria-posinset', String(position - 2));
    await page.keyboard.press('PageDown');
    await expect(page.locator('article:focus')).toHaveAttribute('aria-posinset', String(position - 1));
    await page.keyboard.press('Control+End');
    await expect(composer(page)).toBeFocused();
    await last.focus();
    await page.keyboard.press('Control+Home');
    // This conversation has no older history: the page heading is before the feed.
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  });

  test('focus survives virtualization: parked on the feed, back on the message with the next key', async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    // The newest message, once the view has settled on it (`.last()` alone can still be an older row).
    const last = await waitForNewestMessage(page);
    const key = await last.getAttribute('data-key');
    const newest = page.locator(`article[data-key="${key ?? ''}"]`);
    // The chat opens on its latest page: older ones are loaded first so that far above there are rows to scroll to.
    // "Load earlier" is at the top of the loaded history: the person scrolls back down to the newest message (by its
    // key: `.last()` is whichever row is mounted last, up there).
    await loadEarlierPages(page, 2);
    await scrollFeed(page, 'bottom', async () => {
      await expect(newest).toBeInViewport({ timeout: 2_000 });
    });
    await newest.getByRole('button', { name: en.ui.messageActions.copy }).focus();
    // The user scrolls far away (wheel): the focused row is virtualized away.
    await scrollFeed(page, 'top', async () => {
      await expect(page.locator(`article[data-key="${key ?? ''}"]`)).toHaveCount(0, { timeout: 2_000 });
    });
    await expect(feed(page)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator(`article[data-key="${key ?? ''}"]`)).toBeFocused();
  });

  test('a focused row scrolled away and back gets focus back as it mounts, with no key press', async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    const last = await waitForNewestMessage(page);
    const row = page.locator(`article[data-key="${(await last.getAttribute('data-key')) ?? ''}"]`);
    // Older pages first (far above, rows to scroll to); then back down to the newest message, by its key (see above).
    await loadEarlierPages(page, 2);
    await scrollFeed(page, 'bottom', async () => {
      await expect(row).toBeInViewport({ timeout: 2_000 });
    });
    await row.focus();
    await scrollFeed(page, -6_000, async () => {
      await expect(row).toHaveCount(0, { timeout: 2_000 });
    });
    await expect(feed(page)).toBeFocused();
    await scrollFeed(page, 'bottom', async () => {
      await expect(row).toHaveCount(1, { timeout: 2_000 });
    });
    await expect(row).toBeFocused();
  });

  test('"Jump to latest" hands focus to the newest message without passing through <body>', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    // Read before the view had settled, `.last()` was once an older row (m9998); Jump to latest rightly focused the
    // newest one instead, and the test failed (e2e-cross-2, WebKit, 2026-11-16).
    const newest = await (await waitForNewestMessage(page)).getAttribute('data-key');
    await loadEarlierPages(page, 2);
    const jump = page.getByRole('button', { name: en.ui.chat.phone.latest });
    await scrollFeed(page, -6_000, async () => {
      await expect(jump).toBeVisible({ timeout: 2_000 });
    });
    await jump.focus();
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(page.locator(`article[data-key="${newest ?? ''}"]`)).toBeFocused();
    });
    await expect(jump).toHaveCount(0);
  });
});

test.describe('the feed at 200% text, on every engine', { tag: '@skip-variants' }, () => {
  // Rows are taller than the viewport and the overscan: every move mounts its target first, and the engines
  // differ in when Virtuoso measures and re-renders. (The text-200 variant project covers Chromium alone.)
  test.use({ rootFontSize: '200%' });

  test('PageUp/PageDown move one message at a time, and focus is always on the message moved to', async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
    const last = await waitForNewestMessage(page);
    const position = Number(await last.getAttribute('aria-posinset'));
    await last.focus();
    const focused = page.locator('article:focus');
    await expect(focused).toHaveAttribute('aria-posinset', String(position));
    const moves: readonly ['PageUp' | 'PageDown', number][] = [
      ['PageUp', -1],
      ['PageUp', -2],
      ['PageUp', -3],
      ['PageDown', -2],
      ['PageDown', -1],
    ];
    for (const [key, offset] of moves) {
      await page.keyboard.press(key);
      await expect(focused, `${key} to ${String(position + offset)}`).toHaveAttribute(
        'aria-posinset',
        String(position + offset),
      );
    }
  });
});

test.describe('history edge', () => {
  test('a "Load earlier" page that fails hands focus to the Retry that takes its place', async ({
    page,
    scenario,
    focus,
  }) => {
    test.setTimeout(60_000);
    // The chat's own pages are the person's presses: the first (its latest) arrives, the second fails. The focused
    // control disappears and the Retry gets focus.
    await scenario.goto(
      { conversationId: MOCK_CONVERSATION_IDS.huge },
      endpoint('listCodeSessionMessages', 'error', 2),
    );
    await waitForTimeline(page);
    const loadEarlier = page.getByRole('button', { name: en.code.agent.history.loadEarlier });
    const retry = page.getByRole('button', { name: en.errors.retry });
    await loadEarlier.focus();
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(retry).toBeFocused();
    });
    // Retry from the keyboard: "Load earlier" takes its place, and focus.
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(loadEarlier).toBeFocused();
    });
  });

  test('"Jump to latest" steps aside while focus is in the history edge (it could cover its controls)', async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge });
    await waitForTimeline(page);
    const jump = page.getByRole('button', { name: en.ui.chat.phone.latest });
    const loadEarlier = page.getByRole('button', { name: en.code.agent.history.loadEarlier });
    // Focusing "Load earlier" moves the reader up into older history: not following any more …
    await loadEarlier.focus();
    await expect(loadEarlier).toBeFocused();
    // … but the control that would offer the way back stays out of the way while the edge has focus.
    await expect(jump).toHaveCount(0);
    await feed(page).locator('article').first().focus();
    await expect(jump).toBeVisible();
  });

  test('older history loads only when the person asks, and says so while it loads', async ({ page, scenario }) => {
    // Slow pages, so the loading line is there to see.
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.huge }, endpoint('listCodeSessionMessages', 'slow', 2));
    await waitForTimeline(page);
    const loadEarlier = page.getByRole('button', { name: en.code.agent.history.loadEarlier });
    const loading = page.getByRole('status').filter({ hasText: en.code.agent.history.loadingEarlier });
    // Opening reads the latest page only: nothing older is asked for, nor said to load, on its own.
    await page.waitForTimeout(1_500);
    expect(sessionMessageRequests(await requestLog(page))).toHaveLength(1);
    await expect(loading).toHaveCount(0);
    // The person's press asks for the next page, and the edge says it is loading, then the control is back.
    await loadEarlier.focus();
    await page.keyboard.press('Enter');
    await expect(loading).toBeVisible();
    await expect(loading).toHaveCount(0, { timeout: 15_000 });
    expect(sessionMessageRequests(await requestLog(page))).toHaveLength(2);
    await expect(loadEarlier).toBeVisible();
  });
});

/** The conversation list as exactly two pages: chat.mock.ts's 60 conversations, without the approvals runs. */
const TWO_PAGES = NO_APPROVAL_RUNS;
const withTwoPages = (scenario: ReturnType<typeof endpoint>): ReturnType<typeof endpoint> => ({
  ...scenario,
  endpoints: { ...TWO_PAGES.endpoints, ...scenario.endpoints },
});

test.describe('conversation list footer', () => {
  // Moving focus to "Load more conversations" brings the end of the list into view, which loads the next
  // page by itself (a press while it loads does nothing more): the control goes away under focus.

  test('"Load more conversations" hands focus on: to the last conversation at the end of the list', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto('chat', TWO_PAGES);
    // Medium: the list is in the drawer, opened first.
    const list = await showConversationList(page);
    await list.getByRole('option').first().focus();
    const loadMore = page.getByRole('button', { name: en.chat.sidebar.loadMore });
    await focus.neverOnBody(async () => {
      await loadMore.focus();
      // The mock has two pages: the second is the last, so the control goes away.
      await expect(loadMore).toHaveCount(0);
      await expect(list.getByRole('option').and(page.locator(':focus'))).toHaveCount(1);
    });
  });

  test('a failed page hands focus to its Retry, and the Retry hands it on when the page arrives', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto('chat', withTwoPages(endpoint('listConversations', 'error', 2)));
    // Medium: the list is in the drawer, opened first.
    const list = await showConversationList(page);
    await list.getByRole('option').first().focus();
    const loadMore = page.getByRole('button', { name: en.chat.sidebar.loadMore });
    const retry = page.getByRole('button', { name: en.errors.retry });
    await focus.neverOnBody(async () => {
      await loadMore.focus();
      await expect(retry).toBeFocused();
    });
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(retry).toHaveCount(0);
      // The page that arrived was the last one: the last conversation has focus.
      await expect(list.getByRole('option').and(page.locator(':focus'))).toHaveCount(1);
    });
  });
});

test.describe('focus table', () => {
  test('choosing a conversation: list keeps focus and announces (wide); heading (compact)', async ({
    page,
    scenario,
  }) => {
    await scenario.goto('chat');
    const compact = await page.evaluate(() => document.documentElement.dataset['layout'] === 'compact');
    await recordAnnouncements(page);
    await openFromSidebar(page, 'Markdown formatting tour');
    await waitForTimeline(page);
    if (compact) {
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      return;
    }
    // The list's option (the open chat's Session picker has one of that name too).
    await expect(
      page
        .getByRole('listbox', { name: en.chat.sidebar.listLabel })
        .getByRole('option', { name: /Markdown formatting tour/ }),
    ).toBeFocused();
    await expect
      .poll(async () => (await announcements(page)).map((entry) => entry.text))
      .toContain(en.chat.sidebar.opened.replace('{title}', 'Markdown formatting tour'));
  });

  test('compact: the focused heading names the conversation; Back returns focus to its row', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto('chat');
    test.skip((await layoutOf(page)) !== 'compact', 'list → thread → back is the compact layout');
    await openFromSidebar(page, 'Markdown formatting tour');
    // Focused with its final text (screen readers read a focused heading once).
    await expect(page.getByRole('heading', { level: 1, name: 'Markdown formatting tour' })).toBeFocused();
    await page.getByRole('button', { name: en.chat.thread.back }).focus();
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(
        page
          .getByRole('listbox', { name: en.chat.sidebar.listLabel })
          .getByRole('option', { name: /Markdown formatting tour/ }),
      ).toBeFocused();
    });
  });

  test('compact: New chat focuses the composer at once, and Back returns focus to New chat', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto('chat');
    test.skip((await layoutOf(page)) !== 'compact', 'the compact list has its own New chat');
    const newChat = page.getByRole('button', { name: en.chat.sidebar.newChat });
    await newChat.focus();
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(composer(page)).toBeFocused();
    });
    await page.getByRole('button', { name: en.chat.thread.back }).focus();
    await focus.neverOnBody(async () => {
      await page.keyboard.press('Enter');
      await expect(newChat).toBeFocused();
    });
  });

  test('medium: New chat from the drawer closes it and puts focus in the composer', async ({
    page,
    scenario,
  }, testInfo) => {
    test.skip(!['chromium', 'firefox', 'webkit'].includes(testInfo.project.name), 'desktop projects size it');
    await page.setViewportSize({ width: 800, height: 800 });
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
    await waitForTimeline(page);
    expect(await layoutOf(page)).toBe('medium');
    await page.getByRole('button', { name: en.shell.sidebar.open }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: en.chat.sidebar.newChat }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${paths.home()}$`));
    await expect(drawer).toHaveCount(0);
    await expect(composer(page)).toBeFocused();
    // Not behind anything: nothing hides it from assistive technology, and it is what a pointer would hit.
    expect(await composer(page).evaluate((field) => field.closest('[aria-hidden="true"], [inert]') === null)).toBe(
      true,
    );
    await page.waitForTimeout(500);
    await expect(composer(page)).toBeFocused();
  });
});

test.describe('clipboard', () => {
  test('copy code and copy message read back from the clipboard', async ({ page, scenario, browserName, context }) => {
    const copiedText = await clipboardReader(page, context, browserName);
    await scenario.goto(WELCOME);
    await waitForTimeline(page);
    const block = page.locator('[data-message-content] [data-ui="code-block"]').first();
    await block.scrollIntoViewIfNeeded();
    const expected = ((await block.locator('pre').textContent()) ?? '').replace(/\n$/, '');
    await block.getByRole('button', { name: en.ui.codeBlock.copy }).click();
    await expect.poll(copiedText).toBe(expected);

    const message = feed(page).locator('article').last();
    await message.getByRole('button', { name: en.ui.messageActions.copy }).click();
    await expect.poll(copiedText).not.toBe(expected);
    const text = await copiedText();
    expect(text.length).toBeGreaterThan(20);
    expect(await message.locator('[data-message-content]').innerText()).toContain(
      text.split('\n')[0]?.replace(/[*`]/g, '') ?? '',
    );
  });
});
