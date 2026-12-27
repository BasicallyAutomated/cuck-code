/**
 * The Code tab's Data trail view (A4b.5): on a desktop (the side bar's tab) and on a phone (a sheet from the section
 * above the agent), in its four states, with axe; then a change on the populated project: a value that does not fit
 * its kind keeps Add off, a domain is added and saved. What the trail holds, and that blocks are enforced at the model
 * port, the proxy and the web tools, is proven against the real server by scripts/verify/egress.ts --legs governance.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, STATES } from './support.ts';

const copy = en.code.dataTrail;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, mock }).toString()}`;

/** Opens the view: the side bar's tab on a wide layout, the sheet on a phone. */
async function openView(page: Page): Promise<void> {
  await expect(page.locator('h1')).toHaveText('tiny-math', { timeout: 15_000 });
  if (await isCompact(page)) {
    await page.getByRole('button', { name: copy.label, exact: true }).click();
    await expect(page.getByRole('dialog', { name: copy.title })).toBeVisible();
  } else {
    const tab = page.getByRole('tablist', { name: en.code.sidebar.label }).getByRole('tab', { name: copy.label });
    await tab.focus();
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
}

const region = (page: Page) => page.getByRole('region', { name: copy.region }).last();

test.describe('code · data trail', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const state of STATES) {
    test(`view · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(url(`getCodeProjectDataTrail:${state}`));
      await openView(page);
      const view = region(page);
      await expect(view).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
      if (state === 'error') await expect(view.getByRole('alert').first()).toContainText(copy.unavailable);
      if (state === 'empty') {
        await expect(view.getByText(copy.empty)).toBeVisible();
        await expect(view.getByText(copy.noBlocks)).toBeVisible();
      }
      if (state === 'populated') {
        // Times, people and sessions, beside the blocks.
        await expect(view.getByText('fireworks is blocked for this project').first()).toBeVisible();
        await expect(view.getByText(copy.outcome.blocked).first()).toBeVisible();
        await expect(view.getByText('For Ada Lovelace').first()).toBeVisible();
        await expect(view.getByText('Session Fix the login form').first()).toBeVisible();
        await expect(view.locator('time').first()).toBeVisible();
        await expect(view.getByText(`${copy.kinds['ai-vendor']}: ${copy.vendors.fireworks}`)).toBeVisible();
        await expect(view.getByText(copy.orgBlocksTitle)).toBeVisible();
        // The org's block is a chip (the kind's name is also an option of the form's picker).
        await expect(view.getByText(copy.kinds['claude-code'], { exact: true }).last()).toBeVisible();
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`data-trail-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('a change: a value that does not fit keeps Add off, a domain saves', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    await openView(page);
    const view = region(page);
    const save = view.getByRole('button', { name: copy.save, exact: true });
    const add = view.getByRole('button', { name: copy.add, exact: true });
    await expect(save).toBeDisabled();
    await view.getByRole('combobox', { name: copy.kind }).selectOption({ label: copy.kinds.domain });
    const value = view.getByRole('textbox', { name: copy.value });
    await value.fill('10.0.0.1');
    await expect(view.getByText(copy.invalidValue)).toBeVisible();
    await expect(add).toBeDisabled();
    await value.fill('tracker.example.com');
    await expect(add).toBeEnabled();
    await add.click();
    await expect(view.getByText(`${copy.kinds.domain}: tracker.example.com`)).toBeVisible();
    await expect(save).toBeEnabled();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('data-trail-change.png'), fullPage: true }),
    );
    await save.click();
    await expect(page.getByText(copy.saved)).toBeVisible();
  });
});
