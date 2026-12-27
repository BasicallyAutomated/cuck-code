/**
 * The chat's harnesses, walked against the mock backend on a desktop and a phone (2026-11-29: Codex and
 * OpenCode beside Claude Code):
 *  - the Harness menu lists the server's four harnesses, Codex among them;
 *  - Convert harness… is one modal: what comes along into the picked one (Codex), the carry switch, Convert; the menu
 *    then names Codex and the composer's options menu offers its models;
 *  - Settings › Harnesses: each harness with its status, a Claude account's proxied terminal sign-in, and a ChatGPT
 *    plan's Codex sign-in by device code (the link and the one-time code with a copy button, no code field);
 *  - Import › Import from other harness › OpenCode: its projects in the one dialog, and the job saying what came in,
 *    with Continue.
 * Each step leaves a screenshot in the test's output folder.
 */
import type { Page, TestInfo } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_IMPORT_NEW, CODE_IMPORT_PARAM, CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, isCompact, openAgentSection, openSettings } from './support.ts';

const harness = en.code.agent.harness;
const convert = en.code.agent.convert;
const projectUrl = `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;
const importUrl = `${paths.route('code')}?${new URLSearchParams({ [CODE_IMPORT_PARAM]: CODE_IMPORT_NEW }).toString()}`;

const shot = (page: Page, info: TestInfo, name: string) =>
  page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: false });

/** The chat's Harness menu button (in the agent panel's header, or behind the phone's own section menu). */
async function harnessButton(page: Page) {
  const show = page.getByRole('button', { name: en.code.workspace.showAgent });
  if ((await show.count()) > 0 && (await show.first().isVisible())) await show.first().click();
  const button = page.getByRole('button', { name: /^Harness: / }).filter({ visible: true });
  await expect(button.first()).toBeVisible({ timeout: 15_000 });
  return button.first();
}

test.describe('code: the chat’s harnesses', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('the Harness menu and Convert harness', async ({ page, scenario, cspViolations }, info) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl);
    // The sample chat runs on a paired computer: every harness is refused until it moves back here (Session › Move).
    await (await harnessButton(page)).click();
    await expect(page.getByRole('menuitem', { name: harness.convert })).toBeVisible();
    if (await isCompact(page)) {
      // On a phone: the same modal, every harness refused until the chat moves back here (from its Session section).
      await page.getByRole('menuitem', { name: harness.convert }).click();
      const phoneDialog = page.getByRole('dialog', { name: convert.title });
      await expect(phoneDialog.getByText(convert.elsewhere).first()).toBeVisible();
      await expect(phoneDialog.getByRole('button', { name: convert.confirmNone })).toBeDisabled();
      await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '2-convert-dialog-phone'));
      return;
    }
    await page.keyboard.press('Escape');
    await openAgentSection(page, en.code.agent.tabs.session);
    await page.getByRole('button', { name: en.code.agent.runsOn.move, exact: true }).click();
    const move = page.getByRole('dialog', { name: en.code.agent.runsOn.moveTitle });
    await move.getByRole('combobox', { name: en.code.agent.runsOn.instance }).selectOption('here');
    await move.getByRole('button', { name: en.code.agent.runsOn.save }).click();
    await expect(move).toBeHidden();
    // The Session tab's one Convert harness… button (where "Make this a Claude Code session" was).
    await expect(page.getByRole('button', { name: en.code.agent.runsOn.convert })).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '0-session-tab'));
    await openAgentSection(page, en.code.agent.tabs.chat);
    const menu = await harnessButton(page);
    await menu.click();
    await expect(page.getByRole('menuitem', { name: /^Codex/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: fill(harness.itemUnavailable, { name: 'Codex' }) })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: harness.convert })).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '1-harness-menu'));
    await page.getByRole('menuitem', { name: harness.convert }).click();
    const dialog = page.getByRole('dialog', { name: convert.title });
    await expect(dialog).toBeVisible();
    const codexRadio = dialog.getByRole('radio', { name: new RegExp(`^Codex`) });
    await codexRadio.check();
    await expect(codexRadio).toBeChecked();
    await expect(dialog.getByRole('radio', { name: new RegExp(`^Claude Code`) })).not.toBeChecked();
    await expect(dialog.getByText(fill(convert.carries, { name: 'Codex' }))).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '2-convert-dialog'));
    await dialog.getByRole('button', { name: fill(convert.confirm, { name: 'Codex' }) }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: fill(harness.label, { name: 'Codex' }) }).first()).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '3-on-codex'));
    // The composer's options menu now offers Codex's models.
    const options = page.getByRole('button', { name: /Codex ·/ }).filter({ visible: true });
    if ((await options.count()) > 0) {
      await options.first().click();
      await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '4-codex-models'));
      await page.keyboard.press('Escape');
    }
  });

  test('Settings › Harnesses: status and the proxied terminal sign-in', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl);
    const dialog = await openSettings(page, 'ai');
    const section = dialog.getByRole('list').filter({ has: page.getByRole('heading', { name: 'OpenCode' }) });
    await expect(section.getByRole('heading', { name: 'Codex' })).toBeVisible({ timeout: 15_000 });
    await section.getByRole('heading', { name: 'Claude Code' }).scrollIntoViewIfNeeded();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '5-settings-harnesses'));
    await section.getByRole('button', { name: en.aiAccounts.claude.signIn.action }).first().click();
    const signIn = page.getByRole('dialog', { name: /Sign .* in/ });
    await expect(signIn).toBeVisible();
    await signIn
      .getByRole('button', { name: fill(en.aiAccounts.claude.signIn.start, { harness: 'Claude Code' }) })
      .click();
    await expect(signIn.getByRole('button', { name: en.aiAccounts.claude.signIn.proxy.open })).toBeVisible({
      timeout: 15_000,
    });
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '6-proxied-sign-in'));
  });

  test('Settings › Harnesses: a ChatGPT plan signs in to Codex by device code', async ({
    page,
    scenario,
    cspViolations,
  }, info) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl);
    const dialog = await openSettings(page, 'ai');
    const codex = dialog.getByRole('listitem').filter({ hasText: 'ChatGPT Plus' });
    await expect(codex.first()).toBeVisible({ timeout: 15_000 });
    await codex.first().scrollIntoViewIfNeeded();
    await codex.first().getByRole('button', { name: en.aiAccounts.claude.signIn.action }).click();
    const signIn = page.getByRole('dialog', { name: /Sign .* in/ });
    await expect(signIn).toBeVisible();
    await signIn.getByRole('button', { name: fill(en.aiAccounts.claude.signIn.start, { harness: 'Codex' }) }).click();
    const proxy = en.aiAccounts.claude.signIn.proxy;
    // OpenAI's link and the one-time code to enter there, each with a copy button; no field to paste a code into.
    await expect(signIn.getByRole('button', { name: proxy.open })).toBeVisible({ timeout: 15_000 });
    await expect(signIn.getByText(proxy.deviceWaiting)).toBeVisible();
    await expect(signIn.getByText('QZ7K-M2PRW').first()).toBeVisible();
    await expect(signIn.getByText(proxy.deviceCode, { exact: true }).first()).toBeVisible();
    await expect(signIn.getByRole('textbox', { name: proxy.code })).toHaveCount(0);
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '6b-codex-device-code'));
  });

  test('Import › Import from other harness › OpenCode', async ({ page, scenario, cspViolations }, info) => {
    test.setTimeout(90_000);
    const harnessImport = en.code.imports.harnessImport;
    await scenario.gotoPath(importUrl);
    await page.getByRole('button', { name: harnessImport.open }).click();
    const dialog = page.getByRole('dialog', { name: harnessImport.title });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole('radio', { name: /^OpenCode/ }).check();
    const project = dialog.getByRole('combobox', { name: en.code.imports.form.harnessProject });
    await expect(project).toBeVisible({ timeout: 15_000 });
    await expect(project).not.toHaveValue('');
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '7-import-from-opencode'));
    await dialog.getByRole('button', { name: fill(harnessImport.submit, { name: 'OpenCode' }) }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/From OpenCode, indexed with the project: chats in its history: 14/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByRole('button', { name: fill(en.code.imports.job.harness.continue, { name: 'OpenCode' }) }),
    ).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() => shot(page, info, '8-import-job'));
  });
});
