/**
 * Billing (capability `billing`): the settings sections (plan, usage meters, payment method, invoices), the plans
 * dialog (`?plans`: Monthly / Yearly, the current plan), and the limits end to end on the mock — a switch to
 * Free (whose messages are spent) puts the hard stop above the chat composer; Upgrade opens the plans with the
 * reason; going back to Plus lifts it. Axe and the data-ui check with each open.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, isCompact, SAMPLE_PAGE, settingsDialog, settingsQuery } from './support.ts';

test.skip(!CAPABILITIES.billing.enabled, 'billing is switched off in config/capabilities.ts');

const plansDialog = (page: Page) => page.getByRole('dialog', { name: en.billing.plans.title });
const PLANS = { plans: '' };

test.describe('billing', () => {
  test('settings: plan, usage, payment method and invoices', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE, null, settingsQuery('general'));
    const dialog = settingsDialog(page);
    const plan = dialog.getByRole('region', { name: 'Plus' });
    await expect(plan).toBeVisible();
    await expect(plan.getByText(en.ui.subscription.status.active)).toBeVisible();
    const meters = dialog.getByRole('list', { name: en.billing.settings.plan.usage });
    await expect(meters.getByRole('meter')).toHaveCount(4);
    await expect(dialog.getByRole('region', { name: en.ui.paymentMethod.title })).toContainText(
      fill(en.ui.paymentMethod.card, { brand: 'Visa', last4: '4242' }),
    );
    if (CAPABILITIES.billing.invoices) {
      await expect(dialog.getByRole('table', { name: en.billing.settings.billing.invoices })).toBeVisible();
    }
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await dialog.getByRole('button', { name: en.billing.settings.plan.change }).click();
    await expect(plansDialog(page)).toBeVisible();
  });

  test('plans dialog: every plan, the current one marked, monthly and yearly prices', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto(SAMPLE_PAGE, null, PLANS);
    const dialog = plansDialog(page);
    const list = dialog.getByRole('list', { name: en.billing.plans.label });
    await expect(list.getByRole('article')).toHaveCount(3);
    await expect(dialog.getByRole('button', { name: en.billing.plans.action.current })).toBeDisabled();
    await expect(dialog.getByText(en.ui.priceTag.per.month).first()).toBeVisible();
    await dialog.getByText(en.ui.pricingTable.interval.year, { exact: true }).click();
    await expect(dialog.getByText(en.ui.priceTag.per.year).first()).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('plans')).toBe(false);
  });

  test('limits: Free’s spent messages stop the composer; Upgrade back to Plus lifts it', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.skip(!featureEnabled('chat') || !CAPABILITIES.billing.limits, 'needs the chat tab and billing.limits');
    // New chat's composer is where the plan's limits stop a message (an open chat is the one chat's surface, which
    // has no plan gate: one chat, step 17c). On phones /chat is the list: New chat opens the composer after the plan.
    await scenario.goto('chat', null, PLANS);
    const dialog = plansDialog(page);
    await dialog.getByRole('button', { name: fill(en.billing.plans.action.downgrade, { plan: 'Free' }) }).click();
    const confirm = page.getByRole('alertdialog', {
      name: fill(en.billing.plans.confirmDowngrade.title, { plan: 'Free' }),
    });
    await confirm.getByRole('button', { name: en.billing.plans.confirmDowngrade.confirm }).click();
    await expect(dialog).toHaveCount(0);
    if (await isCompact(page)) await page.getByRole('button', { name: en.chat.sidebar.newChat }).click();

    const notice = page.locator('[data-ui="limit-notice"]');
    await expect(notice).toHaveAttribute('data-level', 'reached');
    await expect(notice).toContainText(fill(en.billing.limit.reached.title, { meter: en.billing.meters.messages }));
    await expect(page.getByRole('button', { name: en.ui.chat.sendSlot.send })).toHaveAttribute('aria-disabled', 'true');
    await a11y.expectNoViolations();

    await notice.getByRole('button', { name: en.billing.limit.upgrade }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(fill(en.billing.plans.reason.meter, { meter: en.billing.meters.messages }));
    await dialog.getByRole('button', { name: fill(en.billing.plans.action.upgrade, { plan: 'Plus' }) }).click();
    await expect(dialog).toHaveCount(0);
    await expect(notice).toHaveCount(0);
  });
});
