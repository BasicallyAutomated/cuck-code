/**
 * The approvals center end to end (the real MockBackend in the API worker): the page × {loading, empty, error,
 * populated} × {light, dark} (axe and the data-ui check), then the untrusted-model dry run decided in the center (one
 * approved as drafted, one edited, one rejected with a comment; on a phone through the list and the open request in
 * turn), the keys (J and K walk the requests) on the desktop layouts, axe with a request open in both
 * schemes, and Settings › Approvals. The mock's state lives in the page, so every flow stays in one document (in-app
 * navigation only).
 */
import type { Locator, Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { describeRouteStates } from './route-states.ts';
import { en, featureEnabled, isCompact, openSettings, reapplyScheme, SCHEMES } from './support.ts';

test.skip(!featureEnabled('approvals'), 'the approvals feature is disabled in config/features.ts');

describeRouteStates({
  id: 'approvals',
  title: en.shell.routes.approvals,
  region: en.approvals.regionLabel,
  emptyText: en.approvals.empty.title,
  errorTitle: en.approvals.errorTitle,
  populatedRole: 'listitem',
});

const DRAFTS = {
  dana: 'Reply to Dana Reyes',
  sam: 'Reply to Sam Okafor',
  priya: 'Reply to Priya Shah',
} as const;

const region = (page: Page): Locator => page.getByRole('region', { name: en.approvals.regionLabel });
const detail = (page: Page): Locator => page.getByRole('region', { name: en.approvals.detail.label });
const list = (page: Page): Locator => page.getByRole('list', { name: en.approvals.list.label });
const approve = (scope: Locator): Locator =>
  scope.getByRole('button', { name: en.ui.approval.action.approve, exact: true });
const reject = (scope: Locator): Locator =>
  scope.getByRole('button', { name: en.ui.approval.action.reject, exact: true });

async function openCenter(page: Page, scenario: ScenarioFixture) {
  await scenario.goto('approvals');
  await expect(region(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
  await expect(list(page)).toBeVisible();
}

/** Opens a request from the list (on a phone, back to the list first when a request is open). */
async function openRequest(page: Page, title: string): Promise<Locator> {
  if ((await isCompact(page)) && (await list(page).count()) === 0) {
    await page.getByRole('button', { name: en.approvals.detail.back }).click();
  }
  await list(page).getByRole('button', { name: title }).click();
  const open = detail(page);
  await expect(open.getByRole('group', { name: new RegExp(title) }).first()).toBeVisible();
  return open;
}

/**
 * Waits until the center moved on from the decided request, then finds it in the history with its status (and goes
 * back to what is waiting).
 */
async function expectDecided(page: Page, id: string, title: string, status: string) {
  await expect(page).not.toHaveURL(new RegExp(`/approvals/${id}(?:$|[?])`, 'u'));
  await page.getByRole('button', { name: en.approvals.view.history, exact: true }).click();
  await expect(page).toHaveURL(/view=history/u);
  await expect(list(page).getByRole('listitem').filter({ hasText: title })).toContainText(status);
  await page.getByRole('button', { name: en.approvals.view.pending, exact: true }).click();
  await expect(page).not.toHaveURL(/view=history/u);
}

test.describe('the untrusted-model dry run', () => {
  test('approve one as drafted, edit one, reject one with a comment', async ({ page, scenario }) => {
    await openCenter(page, scenario);

    let open = await openRequest(page, DRAFTS.dana);
    await approve(open).click();
    await expectDecided(page, 'appr-dry-1', DRAFTS.dana, en.ui.approval.status.approved);

    open = await openRequest(page, DRAFTS.sam);
    const message = open.getByRole('textbox', { name: /Message/ });
    await message.fill('Hi Sam, thanks: it will be paid by Friday.');
    await approve(open).click();
    await expectDecided(page, 'appr-dry-2', DRAFTS.sam, en.ui.approval.status.approved);

    open = await openRequest(page, DRAFTS.priya);
    await open.getByRole('textbox', { name: new RegExp(`^${en.ui.approval.comment.label}`) }).fill('Too eager.');
    await reject(open).click();
    await expectDecided(page, 'appr-dry-3', DRAFTS.priya, en.ui.approval.status.rejected);
  });
});

test.describe('the center', () => {
  test('J and K walk the requests', async ({ page, scenario }) => {
    await openCenter(page, scenario);
    test.skip(await isCompact(page), 'single-key shortcuts are for keyboards: the desktop layouts');
    const current = list(page).locator('[aria-current="true"]');
    await page.keyboard.press('j');
    await expect(page).toHaveURL(/\/approvals\/[^/?]+/u);
    await expect(detail(page).getByRole('group').first()).toBeVisible();
    // The cursor follows the open request once the page has rendered it: the next key reads that render.
    await expect(current).toHaveCount(1);
    const first = (await current.textContent()) ?? '';
    const before = page.url();
    await page.keyboard.press('j');
    await expect(page).not.toHaveURL(before);
    await expect(current).not.toHaveText(first);
    await page.keyboard.press('k');
    await expect(page).toHaveURL(before);
    await expect(current).toHaveText(first);
  });

  for (const scheme of SCHEMES) {
    test(`a request open passes axe (${scheme})`, async ({ page, scenario, a11y }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openCenter(page, scenario);
      await reapplyScheme(page, scheme);
      const open = await openRequest(page, DRAFTS.sam);
      await expect(approve(open)).toBeVisible();
      await a11y.expectNoViolations();
    });
  }

  test('Settings › Approvals shows the trust policies, the coding modes and the routing', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.skip(!CAPABILITIES.approvals.trustPolicies, 'approvals.trustPolicies is off');
    await openCenter(page, scenario);
    const dialog = await openSettings(page, 'privacy');
    const policies = dialog.getByRole('heading', { name: en.approvals.settings.policies.title });
    await policies.scrollIntoViewIfNeeded();
    await expect(policies).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole('heading', { name: en.approvals.settings.modes.title })).toBeAttached();
    await expect(dialog.getByRole('heading', { name: en.approvals.settings.routing.title })).toBeAttached();
    await a11y.expectNoViolations();
  });
});
