/**
 * Closing a plan (2026-11-29: the person moves on to a different feature in the same chat), on the mock: the
 * agent's plan scenario puts the session's plan in the transcript; then Close plan in the Plan
 * panel, `/plan done` in the composer, and on a plan the agent's new step stopped
 *. Each asks first, naming the steps left open, and ends the plan Closed with them listed.
 * Screenshots go to PLAN_CLOSE_SHOTS when it is set (the walk's record).
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, isCompact } from './support.ts';

const copy = en.code;
const closeCopy = copy.plan.close;
const projectUrl = `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;
const agentField = (page: Page) => page.getByRole('textbox', { name: copy.agent.composer.cuck });
const conversation = (page: Page) => page.getByRole('region', { name: copy.agent.transcript });
const SHOTS = process.env['PLAN_CLOSE_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function send(page: Page, text: string): Promise<void> {
  await expect(agentField(page)).toBeEnabled({ timeout: 15_000 });
  await agentField(page).fill(text);
  const button = page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send });
  await expect(button).toBeEnabled();
  await button.click();
}

/** Opens the project, shows the agent's pane, and has the mock agent show its plan. */
async function planShown(page: Page, scenario: { gotoPath(path: string): Promise<unknown> }): Promise<void> {
  await scenario.gotoPath(projectUrl);
  test.skip(await isCompact(page), 'the agent pane with its Plan tab is the IDE’s; phones: code.phone.spec.ts');
  const show = page.getByRole('button', { name: copy.workspace.showAgent });
  if ((await show.count()) > 0) await show.click();
  await send(page, 'plan the price cache');
  await expect(conversation(page)).toContainText('Here is the plan for the price cache', { timeout: 15_000 });
}

const STEPS = 's1. Add the cache, s2. Read through the cache';
const dialog = (page: Page) => page.getByRole('alertdialog');

test.describe('closing a plan', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('Close plan in the Plan panel: asks, then the plan is Closed with its open steps left open', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(60_000);
    await planShown(page, scenario);
    // The plan's card in the transcript offers Close plan too.
    const card = conversation(page).getByRole('group', { name: en.ui.code.parts.kind.plan, exact: true });
    await expect(card).toBeVisible();
    await expect(conversation(page).getByRole('button', { name: closeCopy.action })).toBeVisible();
    // Approve it from the bar above the composer, then close it from the Plan tab.
    await page.getByRole('button', { name: copy.plan.review.approvePlan }).click();
    await page.getByRole('tab', { name: copy.plan.title }).click();
    const panel = page.getByRole('tabpanel', { name: copy.plan.title });
    await expect(panel.getByText(copy.plan.review.status.approved, { exact: true })).toBeVisible();
    await shot(page, '1-plan-approved');
    await panel.getByRole('button', { name: closeCopy.action }).click();
    await expect(dialog(page)).toContainText(fill(closeCopy.confirmOpen, { steps: STEPS }));
    await a11y.expectNoViolations();
    await shot(page, '2-close-confirm');
    await dialog(page).getByRole('button', { name: closeCopy.action }).click();
    await expect(panel.getByText(copy.plan.review.status.closed, { exact: true })).toBeVisible();
    await expect(panel.getByText(fill(closeCopy.leftOpen, { steps: STEPS }))).toBeVisible();
    // Its steps are folded under one line, and nothing offers to close it again.
    await expect(panel.getByRole('button', { name: closeCopy.showSteps })).toBeVisible();
    await expect(page.getByRole('button', { name: closeCopy.action })).toHaveCount(0);
    await shot(page, '3-plan-closed');
  });

  test('/plan done in the composer closes the plan the same way', async ({ page, scenario }) => {
    test.setTimeout(60_000);
    await planShown(page, scenario);
    await send(page, '/plan done');
    await expect(dialog(page)).toContainText(fill(closeCopy.confirmOpen, { steps: STEPS }));
    await shot(page, '4-plan-done-confirm');
    await dialog(page).getByRole('button', { name: closeCopy.action }).click();
    await expect(page.getByText(closeCopy.closed).first()).toBeVisible();
    await page.getByRole('tab', { name: copy.plan.title }).click();
    await expect(
      page.getByRole('tabpanel', { name: copy.plan.title }).getByText(copy.plan.review.status.closed, { exact: true }),
    ).toBeVisible();
    // The card in the transcript says Closed instead of a count it will never finish.
    await page.getByRole('tab', { name: copy.agent.tabs.chat }).click();
    const card = conversation(page).getByRole('group', { name: en.ui.code.parts.kind.plan, exact: true });
    await expect(card).toContainText(copy.plan.review.status.closed);
    await shot(page, '5-plan-done-closed');
  });

  test('a plan the agent’s new step stopped offers Set the plan aside and continue', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(60_000);
    await planShown(page, scenario);
    await page.getByRole('button', { name: copy.plan.review.approvePlan }).click();
    await expect(page.getByRole('button', { name: copy.plan.review.approvePlan })).toHaveCount(0);
    await send(page, 'start the price cache');
    await expect(conversation(page)).toContainText('so the plan went back to you', { timeout: 15_000 });
    const bar = page.getByRole('status').filter({ hasText: closeCopy.stoppedTitle });
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await expect(bar).toContainText('a new step ("Also cache the tax table") is beyond the approved plan');
    await a11y.expectNoViolations();
    await shot(page, '6-plan-stopped');
    await bar.getByRole('button', { name: closeCopy.setAside }).click();
    await expect(dialog(page)).toContainText(fill(closeCopy.confirmOpen, { steps: STEPS }));
    await dialog(page).getByRole('button', { name: closeCopy.action }).click();
    await expect(page.getByRole('status').filter({ hasText: closeCopy.stoppedTitle })).toHaveCount(0);
    await page.getByRole('tab', { name: copy.plan.title }).click();
    await expect(
      page.getByRole('tabpanel', { name: copy.plan.title }).getByText(copy.plan.review.status.closed, { exact: true }),
    ).toBeVisible();
    await shot(page, '7-set-aside-closed');
  });
});
