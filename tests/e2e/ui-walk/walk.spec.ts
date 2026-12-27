/**
 * The A2.40 walk (docs/design/ui-walk/README.md): the screens the finishing pass changed, at 1440×900 and 390×844 (touch
 * emulated), light and dark, against the mock backend. Off unless `UI_WALK=1`; shots go to docs/design/ui-walk/cc.
 * `UI_WALK=1 pnpm exec playwright test tests/e2e/ui-walk --project=chromium`.
 */
import path from 'node:path';
import type { Page } from '@playwright/test';
import { RESEARCH_RUN } from '../../../src/mocks/approvals.mock.ts';
import { en } from '../../../src/copy/en/index.ts';
import { expect, test } from '../fixtures.ts';

const OUT = path.resolve(import.meta.dirname, '../../../docs/design/ui-walk/cc');
const SIZES = [
  { name: 'desktop', width: 1440, height: 900, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
] as const;
const THEMES = ['light', 'dark'] as const;

async function theme(page: Page, value: (typeof THEMES)[number]): Promise<void> {
  await page.emulateMedia({ colorScheme: value });
  await page.evaluate((v) => {
    document.documentElement.dataset['theme'] = v;
  }, value);
}

test.describe('ui walk', () => {
  test.skip(process.env['UI_WALK'] !== '1', 'UI_WALK=1 takes the walk');
  test.describe.configure({ timeout: 180_000 });
  for (const size of SIZES) {
    for (const mode of THEMES) {
      test(`${size.name} ${mode}`, async ({ page, scenario }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        const shoot = async (name: string): Promise<void> => {
          await theme(page, mode);
          await page.waitForTimeout(400);
          await page.screenshot({ path: path.join(OUT, `${name}-${size.name}-${mode}.png`) });
        };
        // A fixture chat is the one chat (a session: its transcript); a run's conversation is not imported (the mock's
        // approvals write it into the chat store), so it says it has not moved yet.
        const openConversation = async (id: string, title: RegExp, moved = true): Promise<void> => {
          const feed = moved ? page.locator('[role="feed"] > article').last() : page.getByText(en.chat.notMoved.title);
          // Through the list, as a person does: the approvals mock adds its conversations once the list has asked
          // (a direct visit on a phone, which draws no list, finds none).
          await scenario.goto('chat');
          const row = page.getByText(title).first();
          await expect(row).toBeVisible({ timeout: 30_000 });
          await row.click();
          await expect(feed)
            .toBeVisible({ timeout: 30_000 })
            .catch(async (error: unknown) => {
              await page.screenshot({ path: path.join(OUT, `debug-${id}-${size.name}-${mode}.png`) });
              throw error;
            });
          await page.waitForTimeout(800);
        };
        await scenario.goto('agents');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByText('Competitor pricing review')).toBeVisible({ timeout: 30_000 });
        await shoot('agents');
        await scenario.goto('approvals');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForTimeout(800);
        await shoot('approvals');
        await openConversation(RESEARCH_RUN.conversationId, /Research · EU cloud pricing/, false);
        await shoot('conv-agent');
        await openConversation('conv-welcome', /Getting started with/);
        await shoot('conv-welcome');
      });
    }
  }
});
