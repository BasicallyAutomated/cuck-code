/**
 * Reflow and resize text (WCAG 1.4.10 / 1.4.4) on every page, in every project — it exists for the variant
 * projects (320×256, 200% text on desktop and on a phone) and costs little elsewhere:
 *  - the page never scrolls sideways (only designated scrollers — code blocks, tables, the timeline — may);
 *  - no element paints its content outside its own box: a box that does not clip or scroll its overflow
 *    draws it over its neighbours (labels over each other, a keycap past the card's edge). Scroll
 *    containers and clipping boxes manage their own overflow and are not flagged; a scroller INSIDE an
 *    element clips what it holds, so its wrapper is not flagged either. One overflowing box also makes each
 *    ancestor up to the next clipping one overflow: the innermost entry in the list is the culprit.
 * axe cannot see either problem, so the states specs' scans pass right over them.
 *
 * And the page stays usable, not just unclipped: a conversation keeps room in the viewport to read a few
 * lines at once. Header, composer and navigation that fit side by side at 1280×1024 can stack up at 400%
 * zoom (320×256) or at 200% text on a phone and squeeze the thread to a sliver that scrolls one line at a
 * time — nothing overflows, so the checks above pass, yet nobody can follow the conversation.
 */
import { MOCK_CONVERSATION_IDS } from '../../src/mocks/chat.mock.ts';
import { expect, test } from './fixtures.ts';
import { describeReflow, type PageUnderTest } from './reflow.ts';
import { ENABLED, SAMPLE_PAGE, settingsDialog, settingsQuery } from './shell/support.ts';

/**
 * Chat, every enabled feature page (config/features.ts) in its first view, and the settings dialog over a sample
 * page. A feature's other views (`?view=`) are checked in its own spec with `describeReflow` (tests/e2e/reflow.ts).
 */
const PAGES: readonly PageUnderTest[] = [
  { name: 'chat (new chat)', target: 'chat' },
  {
    name: 'chat (formatting thread)',
    target: { conversationId: MOCK_CONVERSATION_IDS.formatting },
    // The timeline's own wait (tests/e2e/chat/support.ts waitForTimeline): Virtuoso keeps the list hidden while it
    // measures, which took over 5 s on WebKit in a loaded container (2026-11-19).
    ready: async (page) => {
      await expect(page.locator('[role="feed"] > article').last()).toBeVisible({ timeout: 30_000 });
    },
  },
  ...ENABLED.filter((id) => id !== 'chat').map((id): PageUnderTest => ({ name: id, target: id })),
  {
    name: 'settings dialog',
    target: SAMPLE_PAGE,
    params: settingsQuery('general'),
    ready: async (page) => {
      await expect(settingsDialog(page).getByRole('switch').first()).toBeVisible();
    },
  },
];

/** Lines of message text the thread must show at once, in every project (see the header). */
const MIN_THREAD_LINES = 3;

/**
 * In-page: how much of the thread's scroll viewport is on screen (px), and the line height of the message
 * text it scrolls. The scroller is the feed's nearest scrolling ancestor, whatever renders the list.
 */
function threadRoom(): { readonly visible: number; readonly lineHeight: number; readonly scroller: string } {
  const feed = document.querySelector('[role="feed"]');
  if (!feed) throw new Error('no [role=feed] on the page');
  let scroller: HTMLElement | null = feed.parentElement;
  while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!scroller) throw new Error('the feed has no scrolling ancestor');
  const box = scroller.getBoundingClientRect();
  const top = box.top + scroller.clientTop;
  const bottom = top + scroller.clientHeight;
  const visible = Math.max(0, Math.min(bottom, window.innerHeight) - Math.max(top, 0));
  const text = feed.querySelector('[data-message-content] p') ?? feed.querySelector('[data-message-content]');
  if (!text) throw new Error('no message text in the feed');
  const style = getComputedStyle(text);
  // `normal` is about 1.2 × the font size in every engine.
  const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
  const ui = scroller.getAttribute('data-ui');
  const name = `${scroller.tagName.toLowerCase()}${ui ? `[data-ui=${ui}]` : `.${[...scroller.classList].join('.')}`}`;
  return { visible: Math.round(visible), lineHeight, scroller: name };
}

describeReflow(PAGES);

test.describe('reflow', () => {
  test(`chat (formatting thread): the thread keeps room for ${String(MIN_THREAD_LINES)} lines of text`, async ({
    page,
    scenario,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
    await expect(page.locator('[role="feed"] > article').last()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const room = await page.evaluate(threadRoom);
    const viewport = page.viewportSize();
    expect(
      room.visible,
      `${room.scroller}: ${String(room.visible)} px of thread on a ${String(viewport?.width)}×` +
        `${String(viewport?.height)} viewport, for ${String(MIN_THREAD_LINES)} lines of ${String(room.lineHeight)} px`,
    ).toBeGreaterThanOrEqual(MIN_THREAD_LINES * room.lineHeight);
  });
});
