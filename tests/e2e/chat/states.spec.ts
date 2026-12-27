/**
 * The chat page in every state × color scheme (and every project: desktop, Pixel, …): the page heading is
 * present (and says what it shows: the chat, or why it is not there), the state renders, axe finds
 * nothing, and every button/svg outside message content comes from the UI library (data-ui). Also while a reply
 * streams (the feed `aria-busy`, Stop in the composer). An imported chat is a session: the one chat's surface. Also: each message is a level-2 section, and
 * the thread keeps a usable share of short or zoomed viewports.
 */
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { endpoint, type RouteTarget, type ScenarioInput } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { action, en, feed, fill, send, waitForTimeline } from './support.ts';

interface ChatState {
  readonly name: string;
  readonly target: RouteTarget;
  readonly scenario?: ScenarioInput;
  /** What proves the state rendered. */
  readonly expectation: (page: import('@playwright/test').Page) => Promise<void>;
  /** After the scans: what proves the state still held while they ran. */
  readonly held?: (page: import('@playwright/test').Page) => Promise<void>;
}

const STATES: readonly ChatState[] = [
  {
    name: 'new chat',
    target: 'chat',
    expectation: async (page) => {
      const compact = await page.evaluate(() => document.documentElement.dataset['layout'] === 'compact');
      if (compact) await expect(page.getByRole('listbox', { name: en.chat.sidebar.listLabel })).toBeVisible();
      else await expect(page.getByRole('heading', { level: 2, name: en.chat.welcome.title })).toBeVisible();
    },
  },
  {
    name: 'populated thread',
    target: { conversationId: MOCK_CONVERSATION_IDS.formatting },
    expectation: async (page) => {
      // The list is revealed once Virtuoso has settled on the last message (it hides it until then), within the
      // timeline's own wait (./support.ts waitForTimeline: over 5 s on WebKit in a loaded container, 2026-11-19).
      await expect(feed(page).locator('article').last()).toBeVisible({ timeout: 30_000 });
      // Each message is a section under the page h1: its author is the (visually hidden) h2.
      await expect(feed(page).locator('article').last().getByRole('heading', { level: 2 })).toBeVisible();
    },
  },
  {
    name: 'loading',
    target: { conversationId: MOCK_CONVERSATION_IDS.welcome },
    scenario: 'loading',
    expectation: async (page) => {
      await expect(page.getByRole('region', { name: en.chat.thread.region, exact: true })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    },
  },
  {
    name: 'error',
    target: { conversationId: MOCK_CONVERSATION_IDS.welcome },
    scenario: 'error',
    expectation: async (page) => {
      const thread = page.getByRole('region', { name: en.chat.thread.region, exact: true });
      await expect(thread.getByText(en.chat.thread.error)).toBeVisible();
      await expect(thread.getByRole('button', { name: en.errors.retry })).toBeVisible();
      // The heading says so too (not "Loading conversation…" forever).
      await expect(page.getByRole('heading', { level: 1, name: en.chat.thread.error })).toBeVisible();
    },
  },
  {
    name: 'not found',
    target: { conversationId: 'conv-does-not-exist' },
    expectation: async (page) => {
      await expect(page.getByRole('heading', { level: 1, name: en.chat.thread.notFound })).toBeVisible();
    },
  },
  {
    name: 'streaming reply',
    target: { conversationId: MOCK_CONVERSATION_IDS.welcome },
    // The slow stream variant: tokens at a quarter of the normal pace, so the scans run while it streams.
    scenario: endpoint('sendCodeMessage', 'slow'),
    expectation: async (page) => {
      await waitForTimeline(page);
      await send(page, 'Stream a reply please');
      await expect(feed(page).locator('article').last()).toContainText('This is the', { timeout: 30_000 });
      await expect(feed(page)).toHaveAttribute('aria-busy', 'true');
      await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    },
    held: async (page) => {
      await expect(action(page)).toHaveAttribute('data-mode', 'stop');
    },
  },
  {
    name: 'empty thread',
    target: { conversationId: MOCK_CONVERSATION_IDS.empty },
    expectation: async (page) => {
      // The empty chat says what it is for, with the composer under it.
      await expect(page.getByText(en.code.chats.intro)).toBeVisible();
      await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeVisible();
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`chat states (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    for (const state of STATES) {
      test(state.name, async ({ page, scenario, a11y, dataUi }) => {
        await scenario.goto(state.target, state.scenario);
        await page.emulateMedia({ colorScheme: scheme });
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await state.expectation(page);
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
        await state.held?.(page);
      });
    }
  });
}

test('the thread keeps a usable share of the viewport (small windows, zoomed text)', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.failed });
  await waitForTimeline(page);
  const sizes = await feed(page).evaluate((element) => {
    const scroller = element.closest<HTMLElement>('[data-virtuoso-scroller]');
    if (!scroller) throw new Error('no scroller');
    return {
      thread: scroller.clientHeight,
      viewport: window.innerHeight,
      rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  });
  // At least 40% of the viewport (capped at 20 root font sizes on tall windows): several lines of a
  // message, never a sliver between the header and the composer. Below that, the page scrolls as a whole.
  expect(sizes.thread).toBeGreaterThanOrEqual(Math.min(sizes.viewport * 0.4, sizes.rem * 20) - 1);
  // The composer is one line (A2.40): no keyboard hint under it on any page; the send control names its key
  // (aria-keyshortcuts).
  await expect(page.getByText(en.chat.composer.hintSend)).toHaveCount(0);
});

test('the composer placeholder and label come from the catalog', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
  await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toHaveAttribute(
    'placeholder',
    fill(en.code.chats.placeholder),
  );
});
