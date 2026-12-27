/**
 * Tours (capability `tours.enabled`; `?tours` lets them run in the e2e build): the shell's first-run tour steps
 * through the shell with the keyboard (focus on Next, Back, Escape skips), is remembered after a reload, and the
 * chat's own tour follows on the chat page. Axe and the data-ui check with a step open.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, isCompact, SAMPLE_PAGE } from './support.ts';

test.skip(!CAPABILITIES.tours.enabled, 'tours are switched off in config/capabilities.ts');

const TOURS = { tours: '' };
const stepOf = (index: number, count: number) => fill(en.ui.tour.step, { index: String(index), count: String(count) });

test.describe('tours', () => {
  test('the shell’s tour: keyboard through its steps, skipped with Escape, remembered', async ({
    page,
    scenario,
    a11y,
    dataUi,
    cspViolations,
  }) => {
    await scenario.goto(SAMPLE_PAGE, null, TOURS);
    const first = page.getByRole('dialog', { name: en.platform.tours.shell.nav.title });
    await expect(first).toBeVisible();
    await expect(first.getByRole('button', { name: en.ui.tour.next })).toBeFocused();
    const count = Number(/\d+$/.exec((await first.getByText(/\d/).first().textContent()) ?? '')?.[0] ?? 0);
    expect(count).toBeGreaterThan(1);
    await expect(first).toContainText(stepOf(1, count));
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    // Through ignoringScreenshotArtifacts: Playwright's WebKit build inserts an inline stylesheet per capture.
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: test.info().outputPath('shell-tour.png') }),
    );

    await page.keyboard.press('Enter');
    const second = page.getByRole('dialog').filter({ hasText: stepOf(2, count) });
    await expect(second).toBeVisible();
    await second.getByRole('button', { name: en.ui.tour.back }).click();
    await expect(page.getByRole('dialog', { name: en.platform.tours.shell.nav.title })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await scenario.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('the chat’s tour follows the shell’s on the chat page', async ({ page, scenario, cspViolations }) => {
    test.skip(!featureEnabled('chat'), 'needs the chat tab');
    // The chat tour's anchors (New chat, the composer, the model) are New chat's: an open chat is the one chat's
    // surface (one chat, step 17c), which has none. On phones /chat is the list, whose New chat button opens the
    // composer, and a phone's bottom tabs step aside inside a chat (A2.40), so the shell's tour runs on the list first.
    await scenario.goto('chat', null, TOURS);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const shell = page.getByRole('dialog', { name: en.platform.tours.shell.nav.title });
    await expect(shell).toBeVisible();
    // Done on the last step: Enter on Next until the shell's tour completes, one step at a time (each Enter waits
    // for the step it moved to and for focus on its Next: an Enter sent while a step is still mounting goes nowhere).
    const count = Number(/\d+$/.exec((await shell.getByText(/\d/).first().textContent()) ?? '')?.[0] ?? 0);
    expect(count).toBeGreaterThan(1);
    for (let index = 1; index < count; index++) {
      const current = page.getByRole('dialog').filter({ hasText: stepOf(index, count) });
      await expect(current.getByRole('button', { name: en.ui.tour.next })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog').filter({ hasText: stepOf(index + 1, count) })).toBeVisible();
    }
    await page.getByRole('button', { name: en.ui.tour.done }).click();
    // Compact: the shell's tour ran on the list; the chat's anchors (the composer) are on New chat.
    if (await isCompact(page)) await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();
    const chat = page
      .getByRole('dialog')
      .filter({ hasText: new RegExp(`${en.chat.tour.newChat.title}|${en.chat.tour.composer.title}`) });
    await expect(chat).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: test.info().outputPath('chat-tour.png') }),
    );
  });
});
