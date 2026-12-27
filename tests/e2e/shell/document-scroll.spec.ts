/**
 * The shell owns scrolling: on the views that bring their own scrollers (a chat thread, a new chat, the settings
 * dialog that `/settings` opens) the document itself never scrolls, in either axis, on every project's layout (a
 * box that leaks past the app frame would let the whole page move under the fixed chrome). The gallery checks the
 * same for itself (tests/e2e/gallery/gallery.spec.ts, "the shell owns scrolling").
 */
import type { Page } from '@playwright/test';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { composer, en, waitForTimeline } from '../chat/support.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { settingsDialog } from './support.ts';

interface Case {
  readonly name: string;
  readonly open: (page: Page, scenario: ScenarioFixture) => Promise<void>;
}

const CASES: readonly Case[] = [
  {
    name: 'a chat thread',
    open: async (page, scenario) => {
      await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.formatting });
      await waitForTimeline(page);
    },
  },
  {
    name: 'a new chat',
    open: async (page, scenario) => {
      await scenario.goto('chat');
      // Compact opens on the conversation list: its New chat button opens the empty thread.
      const newChat = page.getByRole('button', { name: en.chat.sidebar.newChat });
      await expect(composer(page).or(newChat).first()).toBeVisible();
      if (!(await composer(page).isVisible())) await newChat.click();
      await expect(composer(page)).toBeVisible();
    },
  },
  {
    name: 'the settings dialog',
    open: async (page, scenario) => {
      await scenario.goto('settings');
      await expect(settingsDialog(page)).toBeVisible();
      await expect(settingsDialog(page).locator('[data-state="loading"]')).toHaveCount(0);
    },
  },
];

/** How far the document itself can scroll (0 when the shell's own scrollers hold everything). */
function documentScroll(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return { block: root.scrollHeight - root.clientHeight, inline: root.scrollWidth - root.clientWidth };
  });
}

test.describe('the shell owns scrolling', () => {
  for (const { name, open } of CASES) {
    test(`${name}: the document does not scroll`, async ({ page, scenario }) => {
      await open(page, scenario);
      expect(await documentScroll(page)).toEqual({ block: 0, inline: 0 });
    });
  }
});
